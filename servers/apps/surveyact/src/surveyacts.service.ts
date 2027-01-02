import { deletionPlan, checkPlan } from './deletion-plan';
import { checkSync, canReview, SyncRequest } from './field-sync';
import { indicatorAccess, validateActivityIki } from './indicators';
import {
  allocate,
  closedThrough,
  codeFor,
  emptyLedger,
  kinds,
  memberKey,
  Kind,
  Ledger,
  Member,
} from './monthly-document-numbers';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  CreateContentIssueDto,
  CreateDistrictDTO,
  createIssueCommentDto,
  CreateJobLetterDTO,
  CreateSPJDTO,
  CreateSubSurveyActivityDTO,
  CreateSurveyActivityDTO,
  CreateUserProgressDTO,
  CreateVillageDTO,
  GenerateMonthlyStaffDocsInput,
  PatchUserSamplesDTO,
  UpdateContentIssueDto,
  updateIssueCommentDto,
  UpdateJobLetterStatusDTO,
  UpdateSPJStatusDTO,
  UpdateSubSurveyActivityDTO,
  UpdateSurveyActivityDTO,
  UpdateUserProgressDTO,
} from './dto/surveyact.dto';
import {
  AgreeState,
  CacahStatus,
  Channel,
  NotificationType,
  TargetType,
  IssueStatus,
  JobLetter,
  SubmitSPJ,
  User,
  SubSurveyStatus,
  ProgressRole,
  Prisma,
} from '@prisma/client';
import { HttpService } from '@nestjs/axios';
import { identity, lastValueFrom } from 'rxjs';
import {
  SubSurveyActivityType,
  SubSurveyProgressType,
} from './types/surveyact.types';
import { FileUpload } from 'graphql-upload-ts';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { StorageService } from './storage.service';
import * as XLSX from 'xlsx';
import { Cron } from '@nestjs/schedule';
import { purgeActivityPhotos, deleteArchive, requestArchive, deleteOriginals, archiveState, processQueue, queuePhotos, downloadActivity, enforce, photoFields, lockPhotos, setPolicy, bucketName } from './activity-photos';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import { renderMonthlyAttachment } from './monthly-attachment';

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

type PpkSnapshotInput = {
  ppkUserId?: string | null;
  ppkName?: string | null;
  ppkNip?: string | null;
};

function getExtLower(name?: string | null) {
  if (!name) return '';
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i).toLowerCase() : '';
}
function pickContentType(ext: string, mime?: string | null) {
  const m = (mime || '').toLowerCase();
  if (m && m !== 'application/octet-stream') return m;
  switch (ext) {
    case '.pdf':
      return 'application/pdf';
    case '.png':
      return 'image/png';
    default:
      return 'image/jpeg';
  }
}

function isAllowedImage(ext: string, mime?: string | null) {
  const allowedExt = new Set(['.jpg', '.jpeg', '.png']);
  const allowedMime = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'application/octet-stream',
  ]);
  const m = (mime || '').toLowerCase();
  return allowedExt.has(ext) || allowedMime.has(m);
}

function normalizeBlockCount(
  raw?: string | null,
  fallback?: string,
): string | null {
  const v = String(raw ?? '').trim();
  if (!v) return fallback ?? null;
  if (v.toUpperCase() === 'DRAFT') return fallback ?? 'DRAFT';
  return v;
}

const spkPeriodFields = {
  startDate: true,
  endDate: true,
  spkHandoverMonth: true,
  handoverMonth: true, // Data lama sebelum bulan SPK dan BAST dipisah.
} as const;

@Injectable()
export class SurveyActivityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly httpService: HttpService,
    private readonly storage: StorageService,
  ) {}

  private readonly MONTHLY_DOC_SPK_FORMAT_KEY = 'MONTHLY_DOC_SPK_FORMAT';
  private readonly MONTHLY_DOC_BAST_FORMAT_KEY = 'MONTHLY_DOC_BAST_FORMAT';
  private readonly DEFAULT_SPK_FORMAT = '{KODE}/16030/HK.600/{MM}/SPK/{YYYY}';
  private readonly DEFAULT_BAST_FORMAT = '{KODE}/16030/HK.600/{MM}/BAST/{YYYY}';

  private buildMonthlyDocNumberFromCode(
    code: string,
    docType: 'SPK' | 'BAST',
    month: number,
    year: number,
    format?: string,
  ) {
    const mm = String(month).padStart(2, '0');
    const yyyy = String(year);
    const safeCode = String(code || '').trim();
    const no = safeCode.replace(/^B-/i, '');
    const template = String(
      format ||
        (docType === 'SPK'
          ? this.DEFAULT_SPK_FORMAT
          : this.DEFAULT_BAST_FORMAT),
    );
    return template
      .replaceAll('{KODE}', safeCode)
      .replaceAll('{NO}', no)
      .replaceAll('{MM}', mm)
      .replaceAll('{M}', String(month))
      .replaceAll('{YYYY}', yyyy)
      .replaceAll('{YY}', yyyy.slice(-2))
      .replaceAll('{DOC}', docType);
  }

  private async getSettingString(key: string, fallback: string) {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key },
      select: { value: true },
    });
    const value = String(row?.value ?? '').trim();
    return value || fallback;
  }

  private async monthlyRegister(
    tx: Prisma.TransactionClient,
    year: number,
    pin: Partial<Record<Kind, number>> & { userId?: string } = {},
  ) {
    if (!Number.isInteger(year) || year < 1900 || year > 9999)
      throw new BadRequestException('Tahun tidak valid.');
    const key = 'MITRA_MONTHLY_REGISTER_V1_' + year;
    // Transaction-scoped lock also protects the first insert for this year.
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(16030600, ${year}::int)`;
    const previous = await tx.systemSetting.findUnique({ where: { key } });
    const locked: Ledger = previous
      ? JSON.parse(previous.value)
      : emptyLedger();
    const recaps = await tx.monthlyAdminDocRecap.findMany({
      where: { year },
      select: { userId: true, month: true, spkNumber: true, bastNumber: true },
    });
    const saved: Record<Kind, Record<string, string>> = { SPK: {}, BAST: {} };
    for (const rec of recaps) {
      const k = memberKey(rec.month, rec.userId);
      for (const kind of kinds) {
        const number = (
          kind === 'SPK' ? rec.spkNumber : rec.bastNumber
        )?.trim();
        if (!number) continue;
        saved[kind][k] = number;
        // Seed from documents issued before the register existed.
        const n = number.match(/^B-(\d+)(?:\D|$)/i);
        if (
          year >= 2027 &&
          n &&
          Number(n[1]) > 0 &&
          locked[kind][k] === undefined
        )
          locked[kind][k] = Number(n[1]);
      }
    }
    const rows = await tx.userProgress.findMany({
      where: {
        progressRole: { in: ['PETUGAS', 'PENGAWAS'] },
        user: { primaryRole: 'User' },
        subSurveyActivity: {
          startDate: { lt: new Date(year + 1, 0, 1) },
          endDate: { gte: new Date(year - 1, 0, 1) }, // Include prior-year activities handed over this year.
        },
      },
      select: {
        userId: true,
        user: { select: { name: true } },
        subSurveyActivity: {
          select: { ...spkPeriodFields, bastHandoverMonth: true },
        },
      },
    });
    const members: Record<Kind, Member[]> = { SPK: [], BAST: [] };
    for (const r of rows) {
      const a = r.subSurveyActivity;
      if (!a) continue;
      for (const kind of kinds) {
        if (this.getActivityReportYear(a, kind) !== year) continue;
        members[kind].push({
          userId: r.userId,
          name: r.user.name ?? '',
          month: this.getActivityReportMonth(a, kind),
        });
      }
    }
    const closed = closedThrough(year);
    const result = emptyLedger();
    for (const kind of kinds) {
      result[kind] = allocate(
        locked[kind],
        members[kind],
        closed,
        locked.closed,
      );
      if (pin.userId && pin[kind]) {
        const k = memberKey(pin[kind]!, pin.userId);
        if (result[kind][k]) locked[kind][k] = result[kind][k];
      }
    }
    if (closed) locked.closed = Math.max(closed, locked.closed ?? 0);
    const value = JSON.stringify(locked);
    if (
      year >= 2027 &&
      value !== (previous?.value ?? JSON.stringify(emptyLedger()))
    ) {
      await tx.systemSetting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      });
    }
    return { result, saved };
  }

  // Capture the existing list before a late addition, even when nobody
  // opened the report after month-end. The write shares the assignment's transaction.
  private async snapshotBeforeLateEntry(
    tx: Prisma.TransactionClient,
    id?: string | string[] | null,
    changes: Record<string, unknown> = {},
  ) {
    if (!id) return;
    const select = { ...spkPeriodFields, bastHandoverMonth: true };
    const activities = Array.isArray(id)
      ? await tx.subSurveyActivity.findMany({
          where: { id: { in: id } },
          select,
        })
      : [await tx.subSurveyActivity.findUnique({ where: { id }, select })];
    const targets = new Set<number>();
    for (const a of activities) {
      if (!a) continue;
      for (const activity of [a, { ...a, ...changes }]) {
        for (const kind of kinds) {
          const year = this.getActivityReportYear(activity, kind);
          const month = this.getActivityReportMonth(activity, kind);
          const closed = closedThrough(year);
          if (year < 2027 || month > closed) continue;
          targets.add(year);
        }
      }
    }
    for (const year of [...targets].sort((a, b) => a - b)) {
      await this.monthlyRegister(tx, year);
    }
  }

  private async documentNumbers(
    year: number,
    pin: Partial<Record<Kind, number>> & { userId?: string } = {},
  ) {
    const [{ result, saved }, spkFormat, bastFormat] = await Promise.all([
      this.prisma.$transaction((tx) => this.monthlyRegister(tx, year, pin)),
      this.getSettingString(
        this.MONTHLY_DOC_SPK_FORMAT_KEY,
        this.DEFAULT_SPK_FORMAT,
      ),
      this.getSettingString(
        this.MONTHLY_DOC_BAST_FORMAT_KEY,
        this.DEFAULT_BAST_FORMAT,
      ),
    ]);
    return (userId: string, month: number) => {
      const k = memberKey(month, userId);
      const spkCode = codeFor(result.SPK[k]);
      const bastCode = codeFor(result.BAST[k]);
      return {
        spkCode,
        bastCode,
        nomorSPK:
          saved.SPK[k] ||
          (spkCode
            ? this.buildMonthlyDocNumberFromCode(
                spkCode,
                'SPK',
                month,
                year,
                spkFormat,
              )
            : ''),
        nomorBAST:
          saved.BAST[k] ||
          (bastCode
            ? this.buildMonthlyDocNumberFromCode(
                bastCode,
                'BAST',
                month,
                year,
                bastFormat,
              )
            : ''),
      };
    };
  }

  async getMonthlyDocNumberSuggestion(
    userId: string,
    month: number,
    year: number,
  ) {
    if (!userId || !Number.isInteger(month) || month < 1 || month > 12)
      throw new BadRequestException('Mitra atau bulan tidak valid.');
    const numbers = await this.documentNumbers(year);
    const { nomorSPK, nomorBAST } = numbers(userId, month);
    return { nomorSPK, nomorBAST };
  }

  private canAccessAll(actor: any) {
    const role = actor?.primaryRole;
    return role === 'Superadmin' || role === 'Keuangan';
  }

  private monthNameId(month: number) {
    const m = Number(month);
    const names = [
      'Januari',
      'Februari',
      'Maret',
      'April',
      'Mei',
      'Juni',
      'Juli',
      'Agustus',
      'September',
      'Oktober',
      'November',
      'Desember',
    ];
    return names[m - 1] ?? '';
  }

  private dayNameId(date: Date) {
    const d = new Date(date);
    const names = [
      'Minggu',
      'Senin',
      'Selasa',
      'Rabu',
      'Kamis',
      'Jumat',
      'Sabtu',
    ];
    return names[d.getDay()];
  }

  private formatDateId(date: Date) {
    const d = new Date(date);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}-${mm}-${yyyy}`;
  }

  private formatDateLongId(date: Date) {
    const d = new Date(date);
    const day = d.getDate();
    const month = this.monthNameId(d.getMonth() + 1);
    const year = d.getFullYear();
    return `${day} ${month} ${year}`;
  }

  private formatDateRangeId(startDate: Date, endDate: Date) {
    const start = new Date(startDate);
    const end = new Date(endDate);
    const startDay = start.getDate();
    const endDay = end.getDate();
    const startMonth = this.monthNameId(start.getMonth() + 1);
    const endMonth = this.monthNameId(end.getMonth() + 1);
    const startYear = start.getFullYear();
    const endYear = end.getFullYear();

    if (startYear === endYear && start.getMonth() === end.getMonth()) {
      return `${startDay} s.d. ${endDay} ${endMonth} ${endYear}`;
    }

    if (startYear === endYear) {
      return `${startDay} ${startMonth} s.d. ${endDay} ${endMonth} ${endYear}`;
    }

    return `${startDay} ${startMonth} ${startYear} s.d. ${endDay} ${endMonth} ${endYear}`;
  }

  private formatNumberID(n: number) {
    const v = Number(n);
    const safe = Number.isFinite(v) ? v : 0;
    return new Intl.NumberFormat('id-ID', {
      maximumFractionDigits: 0,
    }).format(Math.round(safe));
  }

  private terbilang(n: number): string {
    const satuan = [
      '',
      'Satu',
      'Dua',
      'Tiga',
      'Empat',
      'Lima',
      'Enam',
      'Tujuh',
      'Delapan',
      'Sembilan',
      'Sepuluh',
      'Sebelas',
    ];

    const angka = Math.floor(Math.abs(Number(n ?? 0)));
    if (Number.isNaN(angka)) return '';
    if (angka === 0) return 'Nol';
    if (angka < 12) return satuan[angka];
    if (angka < 20) return `${this.terbilang(angka - 10)} Belas`.trim();
    if (angka < 100) {
      return `${this.terbilang(Math.floor(angka / 10))} Puluh${
        angka % 10 ? ' ' + this.terbilang(angka % 10) : ''
      }`.trim();
    }
    if (angka < 200) {
      return `Seratus${angka - 100 ? ' ' + this.terbilang(angka - 100) : ''}`.trim();
    }
    if (angka < 1000) {
      return `${this.terbilang(Math.floor(angka / 100))} Ratus${
        angka % 100 ? ' ' + this.terbilang(angka % 100) : ''
      }`.trim();
    }
    if (angka < 2000) {
      return `Seribu${angka - 1000 ? ' ' + this.terbilang(angka - 1000) : ''}`.trim();
    }
    if (angka < 1000000) {
      return `${this.terbilang(Math.floor(angka / 1000))} Ribu${
        angka % 1000 ? ' ' + this.terbilang(angka % 1000) : ''
      }`.trim();
    }
    if (angka < 1000000000) {
      return `${this.terbilang(Math.floor(angka / 1000000))} Juta${
        angka % 1000000 ? ' ' + this.terbilang(angka % 1000000) : ''
      }`.trim();
    }
    if (angka < 1000000000000) {
      return `${this.terbilang(Math.floor(angka / 1000000000))} Miliar${
        angka % 1000000000 ? ' ' + this.terbilang(angka % 1000000000) : ''
      }`.trim();
    }
    if (angka < 1000000000000000) {
      return `${this.terbilang(Math.floor(angka / 1000000000000))} Triliun${
        angka % 1000000000000 ? ' ' + this.terbilang(angka % 1000000000000) : ''
      }`.trim();
    }

    throw new BadRequestException(
      `Nilai honor terlalu besar untuk dikonversi ke terbilang: ${angka}`,
    );
  }

  private async enrichActor(actor: any) {
    const actorId = actor?.id;
    if (!actorId) return null;

    const dbUser = await this.prisma.user.findUnique({
      where: { id: actorId },
      select: { id: true, primaryRole: true },
    });

    return {
      ...actor,
      ...dbUser,
    };
  }

  private async createInAppNotification(input: {
    recipientId: string;
    actorId?: string | null;
    type: NotificationType;
    targetType: TargetType;
    targetId: string;
    title: string;
    body?: string | null;
    metadata?: any;
    dedupKey?: string;
  }) {
    if (input.dedupKey) {
      const exists = await this.prisma.notification.findFirst({
        where: {
          recipientId: input.recipientId,
          type: input.type,
          targetType: input.targetType,
          targetId: input.targetId,
          channel: Channel.IN_APP,
          metadata: {
            path: ['dedupKey'],
            equals: input.dedupKey,
          },
        },
        select: { id: true },
      });
      if (exists) return;
    }

    await this.prisma.notification.create({
      data: {
        recipientId: input.recipientId,
        actorId: input.actorId ?? null,
        type: input.type,
        targetType: input.targetType,
        targetId: input.targetId,
        title: input.title,
        body: input.body ?? null,
        metadata: input.dedupKey
          ? { ...(input.metadata ?? {}), dedupKey: input.dedupKey }
          : (input.metadata ?? undefined),
        channel: Channel.IN_APP,
      },
    });
  }

  async create(input: CreateSurveyActivityDTO) {
    return this.prisma.surveyActivity.create({ data: input });
  }

  async update(surveyActivityId: string, updateData: UpdateSurveyActivityDTO) {
    const cleanedData = Object.fromEntries(
      Object.entries(updateData).filter(([_, value]) => value != null),
    );

    return this.prisma.surveyActivity.update({
      where: { id: surveyActivityId },
      data: cleanedData,
    });
  }

  async findBySlug(slug: string) {
    const survey = await this.prisma.surveyActivity.findUnique({
      where: { slug },
    });
    if (!survey) throw new NotFoundException('SurveyActivity not found');
    return survey;
  }

  async findAll(actor: any) {
    actor = await this.enrichActor(actor);
    const actorId = actor?.id;
    if (!actorId) return [];

    if (this.canAccessAll(actor)) {
      return this.prisma.surveyActivity.findMany();
    }

    return this.prisma.surveyActivity.findMany({
      where: {
        OR: [
          { chiefId: actorId },
          {
            SubSurveyActivity: {
              some: {
                UserProgress: {
                  some: { userId: actorId },
                },
              },
            },
          },
        ],
      },
    });
  }

  async createSubSurveyActivity(
    input: CreateSubSurveyActivityDTO,
    actorId: string,
  ) {
    const { ikiId, photoPolicy, ...fields } = input;
    const handoverMonth = this.normalizeMonthOrNull(
      (input as any).handoverMonth,
    );
    const spkHandoverMonth = this.normalizeMonthOrNull(
      (input as any).spkHandoverMonth ?? handoverMonth,
    );
    const bastHandoverMonth = this.normalizeMonthOrNull(
      (input as any).bastHandoverMonth ?? handoverMonth,
    );
    return this.prisma.$transaction(async (tx) => {
      await validateActivityIki(
        tx,
        actorId,
        input.surveyActivityId,
        ikiId,
        input.startDate,
      );
      const activity = await tx.subSurveyActivity.create({
        data: {
          ...fields,
          handoverMonth: null,
          spkHandoverMonth,
          bastHandoverMonth,
        },
      });
      await tx.activityIki.create({ data: { activityId: activity.id, ikiId } });
      await setPolicy(tx,activity.id,photoPolicy,actorId);
      return { ...activity, ikiId };
    });
  }

  async updateSubSurveyActivity(
    subSurveyActivityId: string,
    updateData: UpdateSubSurveyActivityDTO,
    actorId: string,
  ) {
    const { ikiId, photoPolicy, ...fields } = updateData;
    const existing = await this.prisma.subSurveyActivity.findUnique({
      where: { id: subSurveyActivityId },
      select: { startDate: true, endDate: true, surveyActivityId: true },
    });
    if (!existing)
      throw new NotFoundException('SubSurveyActivity tidak ditemukan');

    const cleanedData: any = Object.fromEntries(
      Object.entries(fields).filter(([_, value]) => value !== undefined),
    );
    const legacyHandoverMonth = this.normalizeMonthOrNull(
      cleanedData.handoverMonth,
    );
    if ('handoverMonth' in cleanedData) cleanedData.handoverMonth = null;
    if ('spkHandoverMonth' in cleanedData) {
      cleanedData.spkHandoverMonth = this.normalizeMonthOrNull(
        cleanedData.spkHandoverMonth ?? legacyHandoverMonth,
      );
    }
    if ('bastHandoverMonth' in cleanedData) {
      cleanedData.bastHandoverMonth = this.normalizeMonthOrNull(
        cleanedData.bastHandoverMonth ?? legacyHandoverMonth,
      );
    }
    return this.prisma.$transaction(async (tx) => {
      await validateActivityIki(
        tx,
        actorId,
        fields.surveyActivityId,
        ikiId,
        fields.startDate,
        existing.surveyActivityId,
      );
      const previous = await lockPhotos(tx,subSurveyActivityId);
      if (cleanedData.status != null)
        throw new BadRequestException('Gunakan menu Ubah Status Kegiatan.');
      if((previous?.archive || previous?.archiveDeletedAt) && fields.surveyActivityId && fields.surveyActivityId!==existing.surveyActivityId)
        throw new BadRequestException('Kegiatan dengan arsip tidak dapat dibuka kembali atau dipindahkan.');
      await this.snapshotBeforeLateEntry(tx, subSurveyActivityId, cleanedData);
      const activity = await tx.subSurveyActivity.update({
        where: { id: subSurveyActivityId },
        data: cleanedData,
      });
      await tx.activityIki.upsert({
        where: { activityId: activity.id },
        create: { activityId: activity.id, ikiId },
        update: { ikiId },
      });
      await setPolicy(tx,activity.id,photoPolicy,actorId);
      return { ...activity, ikiId };
    });
  }

  async findSubSurveyActivityBySlug(slug: string) {
    const subSurveyActivity = await this.prisma.subSurveyActivity.findUnique({
      where: { slug },
    });
    if (!subSurveyActivity)
      throw new NotFoundException('SubSurveyActivity not found');
    return subSurveyActivity;
  }

  async findSubSurveyActivityTypeBySurveyActivityId(
    surveyActivityId: string,
    actor: any,
  ) {
    actor = await this.enrichActor(actor);
    const actorId = actor?.id;
    if (!actorId) return [];

    const activities = await this.prisma.subSurveyActivity.findMany({
      where: {
        surveyActivityId,
        ...(this.canAccessAll(actor)
          ? {}
          : {
              OR: [
                { surveyActivity: { chiefId: actorId } },
                { UserProgress: { some: { userId: actorId } } },
              ],
            }),
      },
      include: {
        _count: {select:{UserProgress:{where:{samples:{some:{photoPath:{not:null}}}}}}},
        photos:true, indicatorLink: { select: { ikiId: true } } },
    });
    return Promise.all(activities.map(async ({ photos, indicatorLink, _count, ...activity }) => ({
      ...await archiveState(this.prisma,supabase,photos,_count.UserProgress>0),
      ...activity,
      ikiId: indicatorLink?.ikiId ?? null,
    })));
  }

  async findAllSubSurveyActivity() {
    return this.prisma.subSurveyActivity.findMany();
  }

  async getAllSampleTypes() {
    return this.prisma.sampleType.findMany({
      orderBy: { name: 'asc' },
    });
  }

  async createSampleType(name: string) {
    const cleaned = String(name ?? '').trim();
    if (!cleaned)
      throw new BadRequestException('Nama jenis sampel wajib diisi');

    try {
      return await this.prisma.sampleType.create({
        data: { name: cleaned },
      });
    } catch (e: any) {
      if (e?.code === 'P2002') {
        throw new BadRequestException('Jenis sampel sudah ada');
      }
      throw e;
    }
  }

  async getSubSurvey(
    subSurveyActivityId: string,
  ): Promise<SubSurveyActivityType | null> {
    return this.prisma.subSurveyActivity.findUnique({
      where: { id: subSurveyActivityId },
    });
  }

  private async ensureSupervisorProgress(
    tx: Prisma.TransactionClient,
    params: {
      subSurveyActivityId?: string | null;
      superVisorId?: string | null;
      districtId?: string | null;
      blockCount?: string | null;
      villageId?: string | null;
      docsBillPengawas?: string | null;
    },
  ) {
    const subSurveyActivityId = params.subSurveyActivityId ?? null;
    const superVisorId = params.superVisorId ?? null;
    const districtId = params.districtId ?? null;
    const blockCount = normalizeBlockCount(params.blockCount ?? null);
    const villageId = params.villageId ?? null;
    const docsBillPengawas = params.docsBillPengawas ?? null;
    if (!subSurveyActivityId || !superVisorId) return;

    const supUser = await tx.user.findUnique({
      where: { id: superVisorId },
      select: { districtId: true, villageId: true, primaryRole: true },
    });

    const supDistrictId = supUser?.districtId ?? districtId ?? null;
    const supVillageId = supUser?.villageId ?? villageId ?? null;

    const exists = await tx.userProgress.findFirst({
      where: {
        userId: superVisorId,
        subSurveyActivityId,
        progressRole: 'PENGAWAS',
        blockCount: blockCount,
      },
      select: { id: true, docsBill: true },
    });
    const amount = docsBillPengawas?.trim();
    if (amount && this.parseMoney(amount) > this.parseMoney(exists?.docsBill)) {
      await this.assertMonthlyBillLimit(tx, {
        userId: superVisorId,
        subSurveyActivityId,
        addAmount: this.parseMoney(amount),
        excludeProgressIds: exists ? [exists.id] : [],
      });
    }
    if (exists) {
      await tx.userProgress.update({
        where: { id: exists.id },
        data: {
          districtId: supDistrictId,
          villageId: supVillageId,
          ...(amount ? { docsBill: amount } : {}),
        },
      });
      return;
    }
    await tx.userProgress.create({
      data: {
        userId: superVisorId,
        subSurveyActivityId,
        progressRole: 'PENGAWAS',
        totalAssigned: 0,
        submitCount: 0,
        approvedCount: 0,
        rejectedCount: 0,
        blockCount: blockCount,
        districtId: supDistrictId,
        villageId: supVillageId,
        docsBill: amount || '0',
        superVisorId: null,
      },
    });
  }

  async createUserSurveyProgress(
    input: CreateUserProgressDTO,
    actorId?: string,
  ) {
    const { samples, docsBillPengawas, ...rest } = input;

    const draftBlock = `DRAFT-${randomUUID().slice(0, 8)}`;
    (rest as any).blockCount = normalizeBlockCount(
      (rest as any).blockCount,
      draftBlock,
    );
    let totalAssigned = rest.totalAssigned ?? 0;
    let submitCount = rest.submitCount ?? 0;
    let approvedCount = rest.approvedCount ?? 0;
    let rejectedCount = rest.rejectedCount ?? 0;

    if (samples && samples.length > 0) {
      totalAssigned = samples.length;
      submitCount = samples.filter(
        (s) => s.cacahStatus === CacahStatus.Selesai,
      ).length;
      approvedCount = samples.filter(
        (s) => s.approvalStatus === AgreeState.Disetujui,
      ).length;
      rejectedCount = samples.filter(
        (s) => s.approvalStatus === AgreeState.Ditolak,
      ).length;
    }

    const subfilter = await this.prisma.subSurveyActivity.findUnique({
      where: { id: input.subSurveyActivityId },
      select: { endDate: true, status: true },
    });
    if (!subfilter)
      throw new NotFoundException('SubSurveyActivity tidak ditemukan');

    const actor = actorId
      ? await this.prisma.user.findUnique({
          where: { id: actorId },
          select: { roles: true, primaryRole: true },
        })
      : null;

    const isKeuangan =
      !!actor &&
      (actor.primaryRole === 'Keuangan' ||
        (actor.roles ?? []).includes('Keuangan'));

    const now = new Date();
    // const finishedByDate =
    //   now.getTime() > new Date(subfilter.endDate).getTime();
    const finishedByStatus = subfilter.status === 'SELESAI';

    if (finishedByStatus && !isKeuangan) {
      throw new ForbiddenException(
        'Kegiatan sudah selesai. Tidak bisa menambah petugas/pengawas.',
      );
    }

    const petugasUser = await this.prisma.user.findUnique({
      where: { id: input.userId },
      select: { primaryRole: true },
    });
    const petugasCanReceiveHonor = petugasUser?.primaryRole === 'User';
    if (!petugasCanReceiveHonor) {
      (rest as any).docsBill = '0';
    }

    let forcedDocsBillPengawas: string | null | undefined = docsBillPengawas;
    if (rest.superVisorId) {
      const pengawasUser = await this.prisma.user.findUnique({
        where: { id: rest.superVisorId },
        select: { primaryRole: true },
      });
      const pengawasCanReceiveHonor = pengawasUser?.primaryRole === 'User';
      if (!pengawasCanReceiveHonor) {
        forcedDocsBillPengawas = '0';
      }
    }

    // Kedua penugasan harus berhasil bersama, termasuk validasi honor pengawas.
    const created = await this.prisma.$transaction(async (tx) => {
      const config = await lockPhotos(tx,input.subSurveyActivityId);
      if((config?.archive || config?.archiveDeletedAt)) throw new BadRequestException('Kegiatan telah diarsipkan.');
      for(const item of samples ?? []) enforce(config?.policy ?? 'OPSIONAL',item.cacahStatus==='Selesai' || item.approvalStatus==='Disetujui',false,false,false);
      await this.snapshotBeforeLateEntry(tx, input.subSurveyActivityId);
      const addPetugas = this.parseMoney((rest as any)?.docsBill ?? null);
      await this.assertMonthlyBillLimit(tx, {
        userId: input.userId,
        subSurveyActivityId: input.subSurveyActivityId,
        addAmount: addPetugas,
      });

      const created = await tx.userProgress.create({
        data: {
          ...rest,
          totalAssigned,
          submitCount,
          approvedCount,
          rejectedCount,
          samples: samples
            ? {
                create: samples,
              }
            : undefined,
          progressRole: 'PETUGAS',
        },
        include: {
          samples: true,
        },
      });

      await this.ensureSupervisorProgress(tx, {
        superVisorId: created.superVisorId,
        subSurveyActivityId: created.subSurveyActivityId,
        districtId: created.districtId,
        blockCount: created.blockCount,
        villageId: created.villageId,
        docsBillPengawas: forcedDocsBillPengawas ?? null,
      });
      return created;
    });

    const [sub, user, supervisor] = await Promise.all([
      created.subSurveyActivityId
        ? this.prisma.subSurveyActivity.findUnique({
            where: { id: created.subSurveyActivityId },
            select: { name: true },
          })
        : Promise.resolve(null),
      this.prisma.user.findUnique({
        where: { id: created.userId },
        select: { name: true },
      }),
      created.superVisorId
        ? this.prisma.user.findUnique({
            where: { id: created.superVisorId },
            select: { name: true },
          })
        : Promise.resolve(null),
    ]);

    await this.createInAppNotification({
      recipientId: created.userId,
      actorId: actorId ?? null,
      type: NotificationType.USER_PROGRESS_ASSIGNED,
      targetType: TargetType.USER_PROGRESS,
      targetId: created.id,
      title: 'Kamu ditugaskan ke kegiatan survei',
      body: sub?.name
        ? `Kamu ditugaskan pada kegiatan "${sub.name}".`
        : 'Kamu ditugaskan pada kegiatan survei baru.',
    });

    if (created.superVisorId) {
      await this.createInAppNotification({
        recipientId: created.superVisorId,
        actorId: actorId ?? null,
        type: NotificationType.SUPERVISOR_ASSIGNED,
        targetType: TargetType.USER_PROGRESS,
        targetId: created.id,
        title: 'Kamu ditetapkan sebagai pengawas',
        body: sub?.name
          ? `Kamu ditugaskan menjadi pengawas untuk ${user?.name ?? 'petugas'} di "${sub.name}".`
          : `Kamu ditugaskan menjadi pengawas untuk ${user?.name ?? 'petugas'}.`,
        metadata: {
          petugasId: created.userId,
          subSurveyActivityId: created.subSurveyActivityId,
        },
      });
    }

    if (created.samples?.length) {
      await this.createInAppNotification({
        recipientId: created.userId,
        actorId: actorId ?? null,
        type: NotificationType.USER_SAMPLES_ASSIGNED,
        targetType: TargetType.USER_PROGRESS,
        targetId: created.id,
        title: 'Sampel ditambahkan',
        body: `Ada ${created.samples.length} sampel baru untuk kamu kerjakan.`,
        metadata: {
          count: created.samples.length,
          subSurveyActivityId: created.subSurveyActivityId,
        },
      });
    }

    return created;
  }

  async getSamplesByUserProgressId(userProgressId: string) {
    return this.prisma.userSample.findMany({
      where: { userProgressId },
    });
  }

  async getUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async getSubSurveyProgress(subSurveyActivityId: string) {
    const subSurvey = await this.prisma.subSurveyActivity.findUnique({
      where: { id: subSurveyActivityId },
      include: {
        UserProgress: true,
      },
    });

    if (!subSurvey) {
      throw new NotFoundException('SubSurveyActivity tidak ditemukan');
    }

    const totalPetugas = subSurvey.UserProgress.length;
    const submitCount = subSurvey.UserProgress.reduce(
      (acc, p) => acc + p.submitCount,
      0,
    );
    const approvedCount = subSurvey.UserProgress.reduce(
      (acc, p) => acc + p.approvedCount,
      0,
    );
    const rejectedCount = subSurvey.UserProgress.reduce(
      (acc, p) => acc + p.rejectedCount,
      0,
    );

    return {
      startDate: subSurvey.startDate,
      endDate: subSurvey.endDate,
      targetSample: subSurvey.targetSample,
      sampleType: subSurvey.sampleType,
      activityType: subSurvey.activityType,
      totalPetugas,
      submitCount,
      approvedCount,
      rejectedCount,
    };
  }

  async getUserProgressBySubSurveyActivityId(subSurveyActivityId: string) {
    return this.prisma.userProgress.findMany({
      where: { subSurveyActivityId },
      include: {
        user: true,
        subSurveyActivity: true,
        district: true,
        village: true,
        supervisor: true,
        samples: true,
      },
    });
  }

  async getUserProgressById(userProgressId: string) {
    const rows = await this.prisma.userProgress.findUnique({
      where: { id: userProgressId },
      include: {
        user: true,
        subSurveyActivity: {include:{photos:true}},
        district: true,
        village: true,
        supervisor: true,
        samples: true,
      },
    });
    const decorate = (row: NonNullable<typeof rows>) => ({
      ...row, subSurveyActivity: row.subSurveyActivity ? {
        ...row.subSurveyActivity, ...photoFields(row.subSurveyActivity.photos),
      } : null
    });
    return rows ? decorate(rows) : null;
  }

  async getUserProgressPageBySubSurveyActivityId(params: {
    subSurveyActivityId: string;
    page?: number;
    pageSize?: number;
    progressRole?: ProgressRole;
    search?: string;
    superVisorId?: string;
  }) {
    const {
      subSurveyActivityId,
      page = 1,
      pageSize = 200,
      progressRole,
      search,
      superVisorId,
    } = params;

    const safePage = Math.max(1, Number(page) || 1);
    const safePageSize = Math.min(1000, Math.max(1, Number(pageSize) || 200));
    const skip = (safePage - 1) * safePageSize;

    const where: any = { subSurveyActivityId };
    if (progressRole) where.progressRole = progressRole;
    if (superVisorId) where.superVisorId = superVisorId;
    if (search && String(search).trim().length > 0) {
      const keyword = String(search).trim();
      where.OR = [
        {
          user: {
            name: { contains: keyword, mode: 'insensitive' },
          },
        },
        {
          user: {
            email: { contains: keyword, mode: 'insensitive' },
          },
        },
        {
          district: {
            name: { contains: keyword, mode: 'insensitive' },
          },
        },
        {
          district: {
            city: { contains: keyword, mode: 'insensitive' },
          },
        },
        {
          village: {
            name: { contains: keyword, mode: 'insensitive' },
          },
        },
        {
          blockCount: { contains: keyword, mode: 'insensitive' },
        },
      ];
    }

    const [total, items] = await this.prisma.$transaction([
      this.prisma.userProgress.count({ where }),
      this.prisma.userProgress.findMany({
        where,
        skip,
        take: safePageSize,
        orderBy: [{ district: { city: 'asc' } }, { user: { name: 'asc' } }],
        include: {
          user: true,
          subSurveyActivity: true,
          district: true,
          village: true,
          supervisor: true,
        },
      }),
    ]);

    return { items, total, page: safePage, pageSize: safePageSize };
  }

  async activeFieldBlocks(actorId: string, after: string, now = Date.now()) {
    if (!actorId) throw new ForbiddenException();
    const actor = await this.prisma.user.findUniqueOrThrow({
      where: { id: actorId }, select: { roles: true, primaryRole: true },
    });
    const review = [...actor.roles, actor.primaryRole].some(role =>
      ['Admin', 'Superadmin', 'Supervisor'].includes(role));
    // Calendar days in Muara Enim (WIB), independent of the VPS timezone.
    const day = 86400000, offset = 7 * 3600000;
    const start = Math.floor((now + offset) / day) * day - offset;
    const limit = 10;
    const rows = await this.prisma.userProgress.findMany({
      where: {
        ...(after ? { id: { gt: after } } : {}),
        progressRole: 'PETUGAS',
        OR: [{ userId: actorId }, ...(review ? [{ superVisorId: actorId }] : [])],
        subSurveyActivity: {
          status: 'BERJALAN', startDate: { lt: new Date(start + day) }, endDate: { gte: new Date(start) },
        },
      },
      orderBy: { id: 'asc' }, take: limit + 1,
      select: {
        id: true, userId: true, superVisorId: true, blockCount: true,
        district: { select: { name: true } }, village: { select: { name: true } },
        subSurveyActivity: { select: {
          id: true, name: true, startDate: true, endDate: true, activityType: true, status: true,
          photos: { select: { policy: true, archivedAt: true, archiveDeleteStartedAt: true, archiveDeletedAt: true } },
        } },
        samples: { orderBy: { nus: 'asc' }, select: {
          id: true, nus: true, identity: true, geoLat: true, geoLng: true,
          cacahStatus: true, approvalStatus: true, photoPath: true, updatedAt: true,
        } },
      },
    });
    const items = rows.slice(0, limit).map(({ samples, subSurveyActivity, ...row }) => {
      const { photos, ...activity } = subSurveyActivity!;
      return {
        ...row, subSurveyActivity: {
          ...activity, photoPolicy: photos?.policy ?? 'OPSIONAL',
          photosArchived: !!(photos?.archivedAt || photos?.archiveDeleteStartedAt || photos?.archiveDeletedAt),
        },
        samples: samples.map(sample => ({ ...sample, photoPath: !!sample.photoPath })),
      };
    });
    return JSON.stringify({ owner: actorId, items, next: rows.length > limit ? items[limit - 1].id : null });
  }

  async supervisorActivities(actorId:string) {
    if(!actorId) throw new ForbiddenException();
    const u=await this.prisma.user.findUniqueOrThrow({where:{id:actorId}, select:{roles:true,primaryRole:true}});
    const roles=new Set<string>([...u.roles,u.primaryRole]);
    if(!['Admin','Superadmin','Supervisor'].some(r=>roles.has(r))) throw new ForbiddenException();
    const rows=await this.prisma.subSurveyActivity.findMany({
      where:roles.has('Superadmin')?{}:{UserProgress:{some:{progressRole:'PETUGAS',superVisorId:actorId}}},
      select:{id:true,name:true,startDate:true,endDate:true,activityType:true,surveyActivityId:true,
        photos:{select:{archive:true,archiveDeletedAt:true,archiveDeleteStartedAt:true,total:true,nextAttempt:true,failed:true}}}
    });
    return rows.map(({photos,...a})=>({...a,photosArchived:!!photos?.archive&&!photos.archiveDeleteStartedAt,
      archivedCount:photos?.total??0,archiveFailed:!!photos?.failed,archiveQueued:!!photos?.nextAttempt,
      archiveState:photos?.archiveDeletedAt?'DIHAPUS':photos?.archiveDeleteStartedAt?'PENGHAPUSAN':null}));
  }

  async fieldPhoto(id:string,actorId:string) {
    if(!actorId) throw new ForbiddenException();
    const sample=await this.prisma.userSample.findUniqueOrThrow({where:{id},select:{
      photoPath:true,userProgress:{select:{userId:true,superVisorId:true}}}});
    const up=sample.userProgress;
    if(up.userId!==actorId && !await canReview(this.prisma,actorId,up.superVisorId)) throw new ForbiddenException();
    return this.getSamplePhotoSignedUrl(sample.photoPath);
  }

  async getUserProgressSurveyByUserId(userId: string, lite=false) {
    const rows = await this.prisma.userProgress.findMany({
      where: { userId, ...(lite ? {progressRole: 'PETUGAS' as const} : {}) },
      include: {
        user: !lite,
        subSurveyActivity: {include:{photos:true}},
        district: true,
        village: true,
        supervisor: !lite,
        samples: !lite,
      },
    });
    const decorate = (row: NonNullable<typeof rows[number]>) => ({
      ...row, subSurveyActivity: row.subSurveyActivity ? {
        ...row.subSurveyActivity, ...photoFields(row.subSurveyActivity.photos),
      } : null
    });
    return rows.map(decorate);
  }

  async getAllUserSurveyProgress() {
    return this.prisma.userProgress.findMany({
      where: { superVisorId: { not: null } },
      include: {
        user: true,
        subSurveyActivity: true,
        district: true,
        village: true,
        supervisor: true,
      },
    });
  }

  async getAllUserSurveyProgressBySVID(superVisorId: string) {
    return this.prisma.userProgress.findMany({
      where: { superVisorId },
      include: {
        user: true,
        subSurveyActivity: true,
        district: true,
        village: true,
        supervisor: true,
      },
    });
  }

  async updateUserProgress(input: UpdateUserProgressDTO, actorId?: string) {
    const { id, samples, deleteSampleIds, docsBillPengawas, ...rest } =
      input as any;

    if (Object.prototype.hasOwnProperty.call(rest as any, 'blockCount')) {
      const draftBlock = `DRAFT-${String(id).slice(0, 8)}`;
      (rest as any).blockCount = normalizeBlockCount(
        (rest as any).blockCount,
        draftBlock,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const upBefore = await tx.userProgress.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          subSurveyActivityId: true,
          progressRole: true,
          superVisorId: true,
          blockCount: true,
          docsBill: true,
          districtId: true,
          villageId: true,
        },
      });
      if (!upBefore)
        throw new NotFoundException('UserProgress tidak ditemukan');

      const nextUserIdRaw = Object.prototype.hasOwnProperty.call(
        rest as any,
        'userId',
      )
        ? (rest as any).userId
        : upBefore.userId;

      const nextUserId = nextUserIdRaw
        ? String(nextUserIdRaw)
        : upBefore.userId;

      const petugasUser = await tx.user.findUnique({
        where: { id: nextUserId },
        select: { primaryRole: true },
      });
      const petugasCanReceiveHonor = petugasUser?.primaryRole === 'User';
      if (!petugasCanReceiveHonor) {
        (rest as any).docsBill = '0';
      }

      const nextSupIdRaw = Object.prototype.hasOwnProperty.call(
        rest as any,
        'superVisorId',
      )
        ? (rest as any).superVisorId
        : upBefore.superVisorId;

      const nextSupId =
        nextSupIdRaw === null ||
        nextSupIdRaw === undefined ||
        nextSupIdRaw === ''
          ? null
          : String(nextSupIdRaw);

      const pengawasUser = nextSupId
        ? await tx.user.findUnique({
            where: { id: nextSupId },
            select: { primaryRole: true },
          })
        : null;

      const pengawasCanReceiveHonor = pengawasUser?.primaryRole === 'User';

      // Jika pengawas bukan primaryRole User, paksa honor pengawas 0 (walaupun payload isi angka).
      const forcedDocsBillPengawas =
        nextSupId && !pengawasCanReceiveHonor ? '0' : docsBillPengawas;

      const nextSubId =
        rest.subSurveyActivityId ?? upBefore.subSurveyActivityId;
      const moved =
        nextUserId !== upBefore.userId ||
        nextSubId !== upBefore.subSurveyActivityId;
      if (moved || nextSupId !== upBefore.superVisorId) {
        await this.snapshotBeforeLateEntry(
          tx,
          nextSubId && nextSubId !== upBefore.subSurveyActivityId
            ? [upBefore.subSurveyActivityId, nextSubId]
            : nextSubId,
        );
      }
      if (nextSubId && (moved || 'docsBill' in rest)) {
        const nextBill = 'docsBill' in rest ? rest.docsBill : upBefore.docsBill;
        await this.assertMonthlyBillLimit(tx, {
          userId: nextUserId,
          subSurveyActivityId: nextSubId,
          addAmount: this.parseMoney(nextBill),
          excludeProgressIds: [id],
        });
      }

      await tx.userProgress.update({
        where: { id },
        data: { ...rest },
      });

      const upAfter = await tx.userProgress.findUnique({
        where: { id },
        select: {
          id: true,
          progressRole: true,
          subSurveyActivityId: true,
          superVisorId: true,
          districtId: true,
          villageId: true,
          blockCount: true,
        },
      });

      if (
        upAfter &&
        upAfter.progressRole === 'PETUGAS' &&
        upAfter.subSurveyActivityId &&
        upAfter.superVisorId
      ) {
        const oldBlock = upBefore.blockCount ?? null;
        const newBlock = upAfter.blockCount ?? null;

        const oldSup = upBefore.superVisorId ?? null;
        const newSup = upAfter.superVisorId ?? null;

        const isPetugas = upAfter.progressRole === 'PETUGAS';
        const hasSub = !!upAfter.subSurveyActivityId;

        const isRenameBlock = oldBlock !== newBlock;
        const isChangeSupervisor = oldSup !== newSup;

        const supUser = newSup
          ? await tx.user.findUnique({
              where: { id: newSup },
              select: { districtId: true, villageId: true },
            })
          : null;
        const supDistrictId = supUser?.districtId ?? null;
        const supVillageId = supUser?.villageId ?? null;

        if (
          isPetugas &&
          hasSub &&
          newSup &&
          (isRenameBlock || isChangeSupervisor)
        ) {
          const existsNew = await tx.userProgress.findFirst({
            where: {
              userId: newSup,
              subSurveyActivityId: upAfter.subSurveyActivityId,
              progressRole: 'PENGAWAS',
              blockCount: newBlock,
            },
            select: { id: true },
          });
          const oldSupProgress = await tx.userProgress.findFirst({
            where: {
              userId: oldSup ?? newSup,
              subSurveyActivityId: upAfter.subSurveyActivityId,
              progressRole: 'PENGAWAS',
              blockCount: oldBlock,
            },
            select: { id: true, docsBill: true },
          });

          if (!existsNew && oldSupProgress) {
            if (isChangeSupervisor && forcedDocsBillPengawas === undefined) {
              await this.assertMonthlyBillLimit(tx, {
                userId: newSup,
                subSurveyActivityId: upAfter.subSurveyActivityId,
                addAmount: this.parseMoney(oldSupProgress.docsBill),
                excludeProgressIds: [oldSupProgress.id],
              });
            }
            await tx.userProgress.update({
              where: { id: oldSupProgress.id },
              data: {
                userId: newSup,
                blockCount: newBlock,
                districtId: supDistrictId,
                villageId: supVillageId,
              },
            });
          } else if (
            existsNew &&
            oldSupProgress &&
            oldSupProgress.id !== existsNew.id
          ) {
            if (String(oldSupProgress.docsBill ?? '0') === '0') {
              await tx.userProgress.delete({
                where: { id: oldSupProgress.id },
              });
            }
          }
        }
        const existsSup = await tx.userProgress.findFirst({
          where: {
            userId: upAfter.superVisorId,
            subSurveyActivityId: upAfter.subSurveyActivityId,
            progressRole: 'PENGAWAS',
            blockCount: upAfter.blockCount ?? null,
          },
          select: { id: true },
        });

        if (!existsSup) {
          await tx.userProgress.create({
            data: {
              userId: upAfter.superVisorId,
              subSurveyActivityId: upAfter.subSurveyActivityId,
              progressRole: 'PENGAWAS',
              totalAssigned: 0,
              submitCount: 0,
              approvedCount: 0,
              rejectedCount: 0,
              blockCount: upAfter.blockCount ?? null,
              districtId: supDistrictId,
              villageId: supVillageId,
              docsBill: '0',
              superVisorId: null,
            },
          });
        }

        if (
          forcedDocsBillPengawas !== undefined &&
          upAfter.subSurveyActivityId &&
          upAfter.superVisorId
        ) {
          const targetSup = await tx.userProgress.findFirst({
            where: {
              userId: upAfter.superVisorId,
              subSurveyActivityId: upAfter.subSurveyActivityId,
              progressRole: 'PENGAWAS',
              blockCount: upAfter.blockCount ?? null,
            },
            select: { id: true, docsBill: true },
          });

          if (!targetSup) {
            throw new NotFoundException(
              'UserProgress pengawas tidak ditemukan',
            );
          }

          // Baris lama dikecualikan, jadi periksa nilai pengganti secara penuh.
          const nextSup = this.parseMoney(forcedDocsBillPengawas);
          if (
            isChangeSupervisor ||
            nextSup > this.parseMoney(targetSup.docsBill)
          ) {
            await this.assertMonthlyBillLimit(tx, {
              userId: upAfter.superVisorId,
              subSurveyActivityId: upAfter.subSurveyActivityId,
              addAmount: nextSup,
              excludeProgressIds: [targetSup.id],
            });
          }

          await tx.userProgress.update({
            where: { id: targetSup.id },
            data: {
              docsBill:
                forcedDocsBillPengawas !== null &&
                forcedDocsBillPengawas !== undefined
                  ? String(forcedDocsBillPengawas).trim()
                  : '0',
              districtId: supDistrictId,
              villageId: supVillageId,
              blockCount: upAfter.blockCount ?? null,
            },
          });
        }
      }

      const existing = await tx.userSample.findMany({
        where: { userProgressId: id },
        select: {
          id: true,
          nus: true,
          photoPath: true,
          cacahStatus: true,
          approvalStatus: true,
        },
      });

      const config = nextSubId && samples ? await lockPhotos(tx,nextSubId) : null;
      if(nextSubId!==upBefore.subSurveyActivityId && existing.some(e=>e.photoPath))
        throw new BadRequestException('Sampel dengan foto tidak dapat dipindahkan ke kegiatan lain.');
      const existingByNus = new Map(existing.map((s) => [s.nus, s]));
      let createdCount = 0;

      if (samples) {
        const nusSet = new Set<string>();
        for (const s of samples) {
          if (!s?.nus || String(s.nus).trim() === '') {
            throw new BadRequestException('NUS tidak boleh kosong.');
          }
          if (nusSet.has(s.nus)) {
            throw new BadRequestException(`Duplikat NUS di payload: ${s.nus}`);
          }
          nusSet.add(s.nus);
        }

        for (const s of samples) {
          const prev = existingByNus.get(s.nus);
          if (!prev || prev.cacahStatus!==s.cacahStatus || prev.approvalStatus!==s.approvalStatus)
            enforce(config?.policy ?? 'OPSIONAL',s.cacahStatus==='Selesai'||s.approvalStatus==='Disetujui',!!prev?.photoPath,false,!!(config?.archive || config?.archiveDeletedAt));

          if (prev) {
            await tx.userSample.update({
              where: { id: prev.id },
              data: {
                identity: s.identity,
                cacahStatus: s.cacahStatus,
                approvalStatus: s.approvalStatus,
                geoLat: s.geoLat ?? null,
                geoLng: s.geoLng ?? null,
                geoCapturedAt: s.geoCapturedAt ?? null,
              },
            });
          } else {
            await tx.userSample.create({
              data: {
                userProgressId: id,
                nus: s.nus,
                identity: s.identity,
                cacahStatus: s.cacahStatus,
                approvalStatus: s.approvalStatus,
                geoLat: s.geoLat ?? null,
                geoLng: s.geoLng ?? null,
                geoCapturedAt: s.geoCapturedAt ?? null,
              },
            });
            createdCount++;
          }
        }

        const incomingNus = new Set(samples.map((s) => s.nus));
        const toDelete = existing.filter((e) => !incomingNus.has(e.nus));

        if (toDelete.length) {
          await tx.userSample.deleteMany({
            where: { id: { in: toDelete.map((x) => x.id) } },
          });
          await this.storage.removeSampleFiles(
            toDelete.map((x) => x.photoPath),
          );
        }
      }

      if (deleteSampleIds?.length) {
        const willDelete = await tx.userSample.findMany({
          where: { userProgressId: id, id: { in: deleteSampleIds } },
          select: { id: true, photoPath: true },
        });

        await tx.userSample.deleteMany({
          where: { userProgressId: id, id: { in: deleteSampleIds } },
        });

        await this.storage.removeSampleFiles(
          willDelete.map((x) => x.photoPath),
        );
      }

      const all = await tx.userSample.findMany({
        where: { userProgressId: id },
      });

      await tx.userProgress.update({
        where: { id },
        data: {
          totalAssigned: all.length,
          submitCount: all.filter((s) => s.cacahStatus === CacahStatus.Selesai)
            .length,
          approvedCount: all.filter(
            (s) => s.approvalStatus === AgreeState.Disetujui,
          ).length,
          rejectedCount: all.filter(
            (s) => s.approvalStatus === AgreeState.Ditolak,
          ).length,
        },
      });

      const result = await tx.userProgress.findUnique({
        where: { id },
        include: { samples: true },
      });
      if (createdCount > 0) {
        const sub = upBefore.subSurveyActivityId
          ? await tx.subSurveyActivity.findUnique({
              where: { id: upBefore.subSurveyActivityId },
              select: { name: true },
            })
          : null;

        await tx.notification.create({
          data: {
            recipientId: upBefore.userId,
            actorId: actorId ?? null,
            type: NotificationType.USER_SAMPLES_ASSIGNED,
            targetType: TargetType.USER_PROGRESS,
            targetId: upBefore.id,
            title: 'Sampel ditambahkan',
            body: sub?.name
              ? `Ada ${createdCount} sampel baru untuk kegiatan "${sub.name}".`
              : `Ada ${createdCount} sampel baru untuk kamu kerjakan.`,
            metadata: { count: createdCount },
            channel: Channel.IN_APP,
          },
        });
      }

      return result;
    });
  }

  async patchUserSamples(input: PatchUserSamplesDTO, actorId?: string, file?: FileUpload, sync?: SyncRequest) {
    const { userProgressId, updateSamples, createSamples, deleteSampleIds } =
      input;

    const up = await this.prisma.userProgress.findUniqueOrThrow({where:{id:userProgressId}});
    const activityId = up.subSurveyActivityId;
    if(!activityId) throw new BadRequestException('Kegiatan tidak ditemukan.');
    if(sync && file) {
      const replay = await checkSync(this.prisma,up,actorId,input,sync,true);
      if(replay) return {...up,samples:[replay]};
    }
    const sampleId = updateSamples?.[0]?.id ?? randomUUID();
    let uploaded: string | undefined;
    const obsolete: string[]=[];
    if(file) {
      if(up.userId!==actorId || (updateSamples?.length??0)+(createSamples?.length??0)!==1 || deleteSampleIds?.length)
        throw new BadRequestException('Unggah satu foto untuk sampel sendiri.');
      const activity=await this.prisma.subSurveyActivity.findUniqueOrThrow({where:{id:activityId}});
      if(activity.status==='SELESAI') throw new BadRequestException('Kegiatan telah selesai. Unggahan foto ditutup.');
      const config=await this.prisma.activityPhotos.findUnique({where:{activityId}});
      enforce(config?.policy??'OPSIONAL',false,false,true,!!(config?.archive || config?.archiveDeletedAt));
      uploaded=await this.uploadUserSamplePhoto(activityId,up.userId,sampleId,file);
    }
    try {
    const result=await this.prisma.$transaction(async (tx) => {
      // Permit different blocks in parallel while excluding archiving and activity deletion.
      if(sync) {
        await tx.$queryRaw`SELECT id FROM "SubSurveyActivity" WHERE id = ${activityId} FOR SHARE`;
        await tx.$queryRaw`SELECT id FROM "UserProgress" WHERE id = ${userProgressId} FOR UPDATE`;
      }
      const config=sync ? await tx.activityPhotos.findUnique({where:{activityId}}) : await lockPhotos(tx,activityId);
      if(file && (await tx.subSurveyActivity.findUniqueOrThrow({where:{id:activityId}})).status==='SELESAI')
        throw new BadRequestException('Kegiatan telah selesai. Unggahan foto ditutup.');
      const current=await tx.userProgress.findUniqueOrThrow({where:{id:userProgressId}});
      if(current.subSurveyActivityId!==activityId || current.userId!==up.userId)
        throw new BadRequestException('Penugasan berubah. Muat ulang halaman.');
      if(sync) {
        const replay=await checkSync(tx,current,actorId,input,sync,!!file);
        if(replay) {
          if(uploaded) obsolete.push(uploaded);
          return {...current,samples:[replay]};
        }
      }
      const policy=config?.policy??'OPSIONAL';
      if((config?.archive || config?.archiveDeletedAt) && (createSamples?.length || deleteSampleIds?.length))
        throw new BadRequestException('Kegiatan telah diarsipkan.');
      if (updateSamples?.length) {
        for (const s of updateSamples) {
          const prev=await tx.userSample.findFirstOrThrow({where:{id:s.id,userProgressId}});
          if(s.photoPath || (s.photoPath===null && s.cacahStatus!=='Belum_Cacah'))
            throw new BadRequestException('Gunakan unggahan foto pada formulir pencacahan.');
          if((config?.archive || config?.archiveDeletedAt) && (s.cacahStatus || file || s.photoPath!==undefined))
            throw new BadRequestException('Kegiatan telah diarsipkan.');
          const next=uploaded ?? (s.photoPath===null ? null : prev.photoPath);
          enforce(policy,s.cacahStatus==='Selesai'||s.approvalStatus==='Disetujui',!!next || (!!(config?.archive || config?.archiveDeletedAt) && !!prev.photoCapturedAt),!!file,false);
          if(next!==prev.photoPath && prev.photoPath) obsolete.push(prev.photoPath);
          await tx.userSample.update({
            where: { id: s.id },
            data: {
              ...(s.cacahStatus && { cacahStatus: s.cacahStatus }),
              ...(s.approvalStatus && { approvalStatus: s.approvalStatus }),
              ...(s.geoLat !== undefined && { geoLat: s.geoLat }),
              ...(s.geoLng !== undefined && { geoLng: s.geoLng }),
              ...(s.geoCapturedAt && { geoCapturedAt: s.geoCapturedAt }),
              ...(s.identity !== undefined && { identity: s.identity }),
              ...(next!==prev.photoPath && { photoPath: next, photoCapturedAt: next ? new Date():null }),
            },
          });
        }
      }

      if (createSamples?.length) {
        for(const item of createSamples) enforce(policy,item.cacahStatus==='Selesai'||item.approvalStatus==='Disetujui',!!uploaded,!!file,false);
        await tx.userSample.createMany({
          data: createSamples.map((s) => ({
            userProgressId,
            ...(sync && {id:sampleId}),
            ...(uploaded && {id:sampleId,photoPath:uploaded,photoCapturedAt:new Date()}),
            nus: s.nus,
            identity: s.identity,
            cacahStatus: s.cacahStatus,
            approvalStatus: s.approvalStatus,
            geoLat: s.geoLat ?? null,
            geoLng: s.geoLng ?? null,
            geoCapturedAt: s.geoCapturedAt ?? null,
          })),
        });

        const up = await tx.userProgress.findUnique({
          where: { id: userProgressId },
          select: { id: true, userId: true, subSurveyActivityId: true },
        });
        if (up) {
          const sub = up.subSurveyActivityId
            ? await tx.subSurveyActivity.findUnique({
                where: { id: up.subSurveyActivityId },
                select: { name: true },
              })
            : null;
          await tx.notification.create({
            data: {
              recipientId: up.userId,
              actorId: actorId ?? null,
              type: NotificationType.USER_SAMPLES_ASSIGNED,
              targetType: TargetType.USER_PROGRESS,
              targetId: up.id,
              title: 'Sampel ditambahkan',
              body: sub?.name
                ? `Ada ${createSamples.length} sampel baru untuk kegiatan "${sub.name}".`
                : `Ada ${createSamples.length} sampel baru untuk kamu kerjakan.`,
              metadata: { count: createSamples.length },
              channel: Channel.IN_APP,
            },
          });
        }
      }

      if (deleteSampleIds?.length) {
        const willDelete = await tx.userSample.findMany({
          where: { userProgressId, id: { in: deleteSampleIds } },
          select: { photoPath: true },
        });

        await tx.userSample.deleteMany({
          where: { userProgressId, id: { in: deleteSampleIds } },
        });

        for(const item of willDelete) if(item.photoPath) obsolete.push(item.photoPath);
      }

      const totals = await tx.userSample.groupBy({
        by:['cacahStatus','approvalStatus'], where:{userProgressId}, _count:{_all:true}
      });
      const counts={totalAssigned:0,submitCount:0,approvedCount:0,rejectedCount:0};
      for(const group of totals) {
        const n=group._count._all;
        counts.totalAssigned+=n;
        if(group.cacahStatus==='Selesai') counts.submitCount+=n;
        if(group.approvalStatus==='Disetujui') counts.approvedCount+=n;
        if(group.approvalStatus==='Ditolak') counts.rejectedCount+=n;
      }
      return tx.userProgress.update({where:{id:userProgressId},data:counts,
        include:{samples:sync?{where:{id:sampleId}}:true}});
    });
      if(obsolete.length) await this.storage.removeSampleFiles(obsolete).catch(()=>undefined);
      return result;
    } catch(e) {
      if(uploaded && !await this.prisma.userSample.count({where:{photoPath:uploaded}}))
        await this.storage.removeSampleFiles([uploaded]);
      throw e;
    }
  }

  async createDistrict(input: CreateDistrictDTO) {
    return this.prisma.district.create({
      data: input,
    });
  }

  async getAllDistricts() {
    return this.prisma.district.findMany();
  }

  async createVillage(input: CreateVillageDTO) {
    return this.prisma.village.create({ data: input });
  }

  async getVillagesByDistrict(districtId: string) {
    return this.prisma.village.findMany({
      where: { districtId },
      orderBy: { name: 'asc' },
    });
  }

  async getAllVillages() {
    return this.prisma.village.findMany();
  }

  async createSPJ(input: CreateSPJDTO, file?: FileUpload): Promise<SubmitSPJ> {
    let eviDocumentPath: string | null = null;
    let eviOriginalName: string | null = null;
    let eviMimeType: string | null = null;
    let eviSize: number | null = null;

    if (file) {
      const { filename, mimetype, createReadStream } = file;

      const ext = getExtLower(filename);
      const allowedExt = new Set(['.pdf', '.jpg', '.jpeg', '.png']);
      const allowedMime = new Set([
        'application/pdf',
        'application/x-pdf',
        'application/acrobat',
        'application/vnd.adobe.pdf',
        'image/jpeg',
        'image/jpg',
        'image/png',
        'application/octet-stream',
      ]);

      const mimeOk = allowedMime.has((mimetype || '').toLowerCase());
      const extOk = allowedExt.has(ext);
      console.log('[UPLOAD]', {
        filename: file?.filename,
        mimetype: file?.mimetype,
      });

      if (!extOk && !mimeOk) {
        throw new BadRequestException(
          'Tipe file tidak diizinkan. Hanya PDF/JPG/PNG.',
        );
      }

      const contentType = pickContentType(ext, mimetype);
      const key = `spj/${input.subSurveyActivityId}/${input.userId}/${randomUUID()}${ext}`;

      const stream = createReadStream();
      const { error } = await supabase.storage
        .from('spj-docs')
        .upload(key, stream, { contentType, duplex: 'half' as any });
      if (error)
        throw new BadRequestException(
          'Gagal upload ke Storage: ' + error.message,
        );

      eviDocumentPath = key;
      eviOriginalName = filename || null;
      eviMimeType = contentType;
    }

    try {
      return await this.prisma.submitSPJ.create({
        data: {
          userId: input.userId,
          subSurveyActivityId: input.subSurveyActivityId,
          verifyNote: input.verifyNote ?? undefined,
          eviDocumentPath: eviDocumentPath ?? undefined,
          eviOriginalName: eviOriginalName ?? undefined,
          eviMimeType: eviMimeType ?? undefined,
          eviSize: eviSize ?? undefined,
        },
      });
    } catch (dbErr) {
      if (eviDocumentPath) {
        await supabase.storage.from('spj-docs').remove([eviDocumentPath]);
      }
      throw dbErr;
    }
  }

  async getSPJSignedUrl(pathOrNull: string | null) {
    if (!pathOrNull) return null;
    const { data, error } = await supabase.storage
      .from('spj-docs')
      .createSignedUrl(pathOrNull, 60 * 60 * 6);
    if (error) return null;
    return data.signedUrl;
  }

  async getAllSPJ() {
    return this.prisma.submitSPJ.findMany({
      orderBy: { createdAt: 'desc' },
      include: { user: true, subSurveyActivity: true },
    });
  }

  async updateSPJStatus(
    input: UpdateSPJStatusDTO,
    actorId?: string,
  ): Promise<SubmitSPJ> {
    const before = await this.prisma.submitSPJ.findUnique({
      where: { id: input.id },
      select: { id: true, userId: true, subSurveyActivityId: true },
    });
    if (!before) throw new NotFoundException('SubmitSPJ tidak ditemukan');

    const updated = await this.prisma.submitSPJ.update({
      where: { id: input.id },
      data: {
        submitState: input.status,
        verifyNote: input.verifyNote ?? undefined,
        approveDate: input.status === 'Disetujui' ? new Date() : undefined,
      },
    });
    const sub = await this.prisma.subSurveyActivity.findUnique({
      where: { id: before.subSurveyActivityId },
      select: { name: true },
    });

    if (input.status === AgreeState.Disetujui) {
      await this.createInAppNotification({
        recipientId: before.userId,
        actorId: actorId ?? null,
        type: NotificationType.SUBMIT_SPJ_APPROVED,
        targetType: TargetType.SUBMIT_SPJ,
        targetId: before.id,
        title: 'SPJ disetujui',
        body: sub?.name
          ? `SPJ kamu untuk kegiatan "${sub.name}" sudah disetujui.`
          : 'SPJ kamu sudah disetujui.',
      });
    }

    if (input.status === AgreeState.Ditolak) {
      await this.createInAppNotification({
        recipientId: before.userId,
        actorId: actorId ?? null,
        type: NotificationType.SUBMIT_SPJ_REJECTED,
        targetType: TargetType.SUBMIT_SPJ,
        targetId: before.id,
        title: 'SPJ ditolak',
        body: sub?.name
          ? `SPJ kamu untuk kegiatan "${sub.name}" ditolak. Catatan: ${input.verifyNote ?? '-'}`
          : `SPJ kamu ditolak. Catatan: ${input.verifyNote ?? '-'}`,
        metadata: { verifyNote: input.verifyNote ?? null },
      });
    }

    return updated;
  }

  async getJobLetterSignedUrl(path: string | null) {
    if (!path) return null;
    const { data, error } = await supabase.storage
      .from('jobletter-docs')
      .createSignedUrl(path, 60 * 60);
    if (error) return null;
    return data?.signedUrl ?? null;
  }

  async getSamplePhotoSignedUrl(path: string | null) {
    if (!path) return null;
    const { data, error } = await supabase.storage
      .from(bucketName())
      .createSignedUrl(path, 60 * 60);
    if (error) return null;
    return data?.signedUrl ?? null;
  }

  private async uploadUserSamplePhoto(activityId:string, userId:string, sampleId:string, file:FileUpload) {
    const { filename, mimetype, createReadStream } = file;
    const ext = getExtLower(filename);
    if (!isAllowedImage(ext, mimetype) || !['.jpg','.jpeg','.png'].includes(ext)) {
      throw new BadRequestException(
        'Tipe foto tidak diizinkan. Hanya JPG/PNG.',
      );
    }

    const bucket = process.env.SUPABASE_SAMPLE_BUCKET || 'sample-photos';

    const key = `samples/${activityId}/${userId}/${sampleId}/${randomUUID()}${ext || '.jpg'}`;
    const stream = createReadStream();

    const contentType = pickContentType(ext, mimetype);
    const { error } = await supabase.storage
      .from(bucket)
      .upload(key, stream, { contentType, duplex: 'half' as any });
    if (error) {
      throw new BadRequestException('Gagal upload foto: ' + error.message);
    }

    return key;
  }

  async createJobLetter(
    input: CreateJobLetterDTO,
    file?: FileUpload,
  ): Promise<JobLetter> {
    let eviLetterPath: string | null = null;
    let eviLetterOriginalName: string | null = null;
    let eviLetterMimeType: string | null = null;
    let eviLetterSize: number | null = null;

    if (file) {
      const { filename, mimetype, createReadStream } = file;

      const { data: b } = await supabase.storage.getBucket('jobletter-docs');
      if (!b)
        throw new BadRequestException(
          'Bucket belum tersedia: ' + 'jobletter-docs',
        );
      const ext = getExtLower(filename);
      const allowedExt = new Set(['.pdf', '.jpg', '.jpeg', '.png']);
      const allowedMime = new Set([
        'application/pdf',
        'application/x-pdf',
        'application/acrobat',
        'application/vnd.adobe.pdf',
        'image/jpeg',
        'image/jpg',
        'image/png',
        'application/octet-stream',
      ]);
      if (
        !allowedExt.has(ext) &&
        !allowedMime.has((mimetype || '').toLowerCase())
      ) {
        throw new BadRequestException(
          'Tipe file tidak diizinkan. Hanya PDF/JPG/PNG.',
        );
      }

      const contentType = pickContentType(ext, mimetype);
      const key = `jobletter/${input.subSurveyActivityId}/${input.userId}/${randomUUID()}${ext}`;

      const stream = createReadStream();
      const { error } = await supabase.storage
        .from('jobletter-docs')
        .upload(key, stream, { contentType, duplex: 'half' as any });
      if (error)
        throw new BadRequestException(
          'Gagal upload ke Storage: ' + error.message,
        );

      eviLetterPath = key;
      eviLetterOriginalName = filename || null;
      eviLetterMimeType = contentType;
    }

    return this.prisma.jobLetter.create({
      data: {
        userId: input.userId,
        subSurveyActivityId: input.subSurveyActivityId,
        region: input.region,
        submitDate: input.submitDate,

        eviFieldUrl: input.eviFieldUrl ?? undefined,
        eviSTUrl: input.eviSTUrl ?? undefined,

        eviLetterPath: eviLetterPath ?? undefined,
        eviLetterOriginalName: eviLetterOriginalName ?? undefined,
        eviLetterMimeType: eviLetterMimeType ?? undefined,
        eviLetterSize: eviLetterSize ?? undefined,
      },
    });
  }

  async getAllJobLetters() {
    return this.prisma.jobLetter.findMany({
      orderBy: { createdAt: 'desc' },
      include: { user: true, subSurveyActivity: true },
    });
  }

  async updateJobLetterStatus(
    input: UpdateJobLetterStatusDTO,
    actorId?: string,
  ): Promise<JobLetter> {
    const before = await this.prisma.jobLetter.findUnique({
      where: { id: input.id },
      select: { id: true, userId: true, subSurveyActivityId: true },
    });
    if (!before) throw new NotFoundException('Surat tugas tidak ditemukan');

    const updated = await this.prisma.jobLetter.update({
      where: { id: input.id },
      data: {
        agreeState: input.status,
        rejectNote: input.rejectNote ?? undefined,
        approveDate: input.status === 'Disetujui' ? new Date() : undefined,
      },
    });
    const sub = await this.prisma.subSurveyActivity.findUnique({
      where: { id: before.subSurveyActivityId },
      select: { name: true },
    });

    if (input.status === AgreeState.Disetujui) {
      await this.createInAppNotification({
        recipientId: before.userId,
        actorId: actorId ?? null,
        type: NotificationType.JOB_LETTER_APPROVED,
        targetType: TargetType.JOB_LETTER,
        targetId: before.id,
        title: 'Surat tugas disetujui',
        body: sub?.name
          ? `Surat tugas kamu untuk "${sub.name}" sudah disetujui.`
          : 'Surat tugas kamu sudah disetujui.',
      });
    }

    if (input.status === AgreeState.Ditolak) {
      await this.createInAppNotification({
        recipientId: before.userId,
        actorId: actorId ?? null,
        type: NotificationType.JOB_LETTER_REJECTED,
        targetType: TargetType.JOB_LETTER,
        targetId: before.id,
        title: 'Surat tugas ditolak',
        body: sub?.name
          ? `Surat tugas kamu untuk "${sub.name}" ditolak. Catatan: ${input.rejectNote ?? '-'}`
          : `Surat tugas kamu ditolak. Catatan: ${input.rejectNote ?? '-'}`,
        metadata: { rejectNote: input.rejectNote ?? null },
      });
    }

    return updated;
  }

  async getAllSubSurveyProgress(actor: any): Promise<SubSurveyProgressType[]> {
    actor = await this.enrichActor(actor);
    const actorId = actor?.id;
    if (!actorId) return [];

    const where = this.canAccessAll(actor)
      ? {}
      : {
          OR: [
            { surveyActivity: { chiefId: actorId } },
            { UserProgress: { some: { userId: actorId } } },
          ],
        };

    const subSurveys = await this.prisma.subSurveyActivity.findMany({
      where,
      include: { UserProgress: true },
      orderBy: { startDate: 'asc' },
    });

    const now = new Date();
    const MS_PER_DAY = 24 * 60 * 60 * 1000;
    const enableEndSoonNotif = process.env.PROGRESS_NOTIFY_ON_QUERY === 'true';

    if (enableEndSoonNotif) {
      for (const s of subSurveys) {
        const diffDays = Math.ceil(
          (s.endDate.getTime() - now.getTime()) / MS_PER_DAY,
        );
        if (diffDays === 3 || diffDays === 2 || diffDays === 1) {
          const endKey = s.endDate.toISOString().slice(0, 10);
          for (const p of s.UserProgress) {
            await this.createInAppNotification({
              recipientId: p.userId,
              actorId: null,
              type: NotificationType.SUBSURVEY_END_SOON,
              targetType: TargetType.SUBSURVEY_ACTIVITY,
              targetId: s.id,
              title: 'Tenggat kegiatan mendekat',
              body: `Kegiatan "${s.name}" akan berakhir dalam ${diffDays} hari (tenggat: ${endKey}).`,
              dedupKey: `endsoon:${s.id}:${endKey}:${diffDays}`,
              metadata: { endDate: endKey, diffDays },
            });
          }
        }
      }
    }

    return subSurveys.map((s) => {
      const totalPetugas = s.UserProgress.length;
      const submitCount = s.UserProgress.reduce(
        (a, p) => a + (p.submitCount ?? 0),
        0,
      );
      const approvedCount = s.UserProgress.reduce(
        (a, p) => a + (p.approvedCount ?? 0),
        0,
      );
      const rejectedCount = s.UserProgress.reduce(
        (a, p) => a + (p.rejectedCount ?? 0),
        0,
      );

      return {
        name: s.name,
        subSurveyActivityId: s.id,
        startDate: s.startDate,
        endDate: s.endDate,
        targetSample: s.targetSample ?? 0,
        sampleType: s.sampleType,
        activityType: s.activityType,
        totalPetugas,
        submitCount,
        approvedCount,
        rejectedCount,
        district: undefined,
      };
    });
  }

  async getMonthlySurveyStats(subSurveyActivityId?: string) {
    const now = new Date();

    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    endOfMonth.setHours(23, 59, 59, 999);

    let rangeStart = startOfMonth;
    let rangeEnd = endOfMonth;

    let activeSubSurveyActivityIds: string[] = [];

    if (subSurveyActivityId) {
      const sub = await this.prisma.subSurveyActivity.findUnique({
        where: { id: subSurveyActivityId },
        select: { id: true, startDate: true, endDate: true },
      });

      if (!sub?.startDate || !sub?.endDate) {
        throw new Error('startDate/endDate belum di-set untuk kegiatan ini');
      }

      const activityStart = new Date(sub.startDate);
      const activityEnd = new Date(sub.endDate);
      activityEnd.setHours(23, 59, 59, 999);

      rangeStart = activityStart > startOfMonth ? activityStart : startOfMonth;
      rangeEnd = activityEnd < endOfMonth ? activityEnd : endOfMonth;

      if (rangeStart > rangeEnd) {
        return {
          totalJobLetters: 0,
          totalSPJ: 0,
          totalActiveUsers: 0,
          activeUserIds: [],
          activeSubSurveyActivityIds: [],
        };
      }

      activeSubSurveyActivityIds = [sub.id];
    } else {
      const actives = await this.prisma.subSurveyActivity.findMany({
        where: {
          startDate: { lte: endOfMonth },
          endDate: { gte: startOfMonth },
        },
        select: { id: true },
      });
      activeSubSurveyActivityIds = actives.map((x) => x.id);
    }

    if (!activeSubSurveyActivityIds.length) {
      return {
        totalJobLetters: 0,
        totalSPJ: 0,
        totalActiveUsers: 0,
        activeUserIds: [],
        activeSubSurveyActivityIds: [],
      };
    }

    const activeUserIds = await this.prisma.userProgress
      .findMany({
        where: {
          subSurveyActivityId: { in: activeSubSurveyActivityIds },
        },
        distinct: ['userId'],
        select: { userId: true },
      })
      .then((res) => res.map((r) => r.userId));

    const [totalJobLetters, totalSPJ] = await Promise.all([
      this.prisma.jobLetter.count({
        where: {
          subSurveyActivityId: { in: activeSubSurveyActivityIds },
          createdAt: { gte: rangeStart, lte: rangeEnd },
        },
      }),

      this.prisma.submitSPJ.count({
        where: {
          subSurveyActivityId: { in: activeSubSurveyActivityIds },
          createdAt: { gte: rangeStart, lte: rangeEnd },
        },
      }),
    ]);

    return {
      totalJobLetters,
      totalSPJ,
      totalActiveUsers: activeUserIds.length,
      activeUserIds,
      activeSubSurveyActivityIds,
    };
  }

  private async assertMonthlyBillLimit(
    tx: Prisma.TransactionClient,
    params: {
      userId: string;
      subSurveyActivityId: string;
      addAmount: number;
      excludeProgressIds?: string[];
    },
  ) {
    const {
      userId,
      subSurveyActivityId,
      addAmount,
      excludeProgressIds = [],
    } = params;
    if (!Number.isFinite(addAmount) || addAmount <= 0) return;
    const [u, sub] = await Promise.all([
      tx.user.findUnique({
        where: { id: userId },
        select: { limit_bill: true, name: true, primaryRole: true },
      }),
      tx.subSurveyActivity.findUnique({
        where: { id: subSurveyActivityId },
        select: { name: true, ...spkPeriodFields },
      }),
    ]);

    if (!u) throw new NotFoundException('User tidak ditemukan');
    if (!sub) throw new NotFoundException('SubSurveyActivity tidak ditemukan');

    // Selain primaryRole User tidak dihitung honor.
    // Jadi tidak perlu dicek batas honor.
    if (u.primaryRole !== 'User') return;

    const limit = this.parseMoney(u.limit_bill);
    if (!Number.isFinite(limit) || limit <= 0) return;

    const month = this.getActivityReportMonth(sub, 'SPK');
    const year = this.getActivityReportYear(sub, 'SPK');
    // Rentang tahun hanya membatasi kandidat. Kegiatan lintas bulan
    // dibebankan tepat sekali, sesuai periode SPK di Pemakaian Mitra Bulanan.
    const progresses = await tx.userProgress.findMany({
      where: {
        userId,
        progressRole: { in: ['PETUGAS', 'PENGAWAS'] },
        ...(excludeProgressIds.length
          ? { id: { notIn: excludeProgressIds } }
          : {}),
        subSurveyActivity: {
          startDate: { lt: new Date(year + 1, 0, 1) },
          endDate: { gte: new Date(year, 0, 1) },
        },
      },
      select: {
        docsBill: true,
        subSurveyActivity: { select: spkPeriodFields },
      },
    });

    const currentTotal = progresses.reduce((total, progress) => {
      const activity = progress.subSurveyActivity;
      if (
        !activity ||
        !this.activityMatchesReportPeriod(activity, month, year, 'SPK')
      ) {
        return total;
      }
      return total + this.parseMoney(progress.docsBill);
    }, 0);

    if (currentTotal + addAmount > limit) {
      throw new BadRequestException(
        `Batas honor SPK ${this.monthNameId(month)} ${year} terlampaui untuk ${u.name || 'mitra'}. ` +
          `Batas Rp${this.formatNumberID(limit)}, honor lain Rp${this.formatNumberID(currentTotal)}, ` +
          `sisa Rp${this.formatNumberID(limit - currentTotal)}, ` +
          `honor yang diajukan Rp${this.formatNumberID(addAmount)}. ` +
          `Kegiatan: ${sub.name || '-'}.`,
      );
    }
  }

  async getMonthlyActivityStaffUsage(year: number, actor: any, month?: number) {
    actor = await this.enrichActor(actor);
    const actorId = actor?.id;
    if (!actorId) return [];

    const monthFrom = typeof month === 'number' && month >= 1 && month <= 12;
    const from = new Date(year, 0, 1);
    const to = new Date(year, 11, 31);
    to.setHours(23, 59, 59, 999);

    const canAccessAll = this.canAccessAll(actor);

    const accessWhere = canAccessAll
      ? {}
      : {
          OR: [
            { surveyActivity: { chiefId: actorId } },
            { UserProgress: { some: { userId: actorId } } },
          ],
        };

    const subs = await this.prisma.subSurveyActivity.findMany({
      where: {
        startDate: { lte: to },
        endDate: { gte: from },
        ...accessWhere,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        startDate: true,
        endDate: true,
        handoverMonth: true,
        spkHandoverMonth: true,
        bastHandoverMonth: true,
        surveyActivity: {
          select: { slug: true, chiefId: true },
        },
      },
      orderBy: { startDate: 'asc' },
    });

    const visibleSubs = subs.filter((s) =>
      this.activityMatchesReportPeriod(s, monthFrom ? month : undefined, year),
    );

    if (!visibleSubs.length) return [];

    const subIds = visibleSubs.map((s) => s.id);
    const userProgresses = await this.prisma.userProgress.findMany({
      where: {
        subSurveyActivityId: { in: subIds },
        progressRole: { in: ['PETUGAS', 'PENGAWAS'] },
        user: {
          primaryRole: 'User',
        },
      },
      distinct: ['subSurveyActivityId', 'userId'],
      select: {
        subSurveyActivityId: true,
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            primaryRole: true,
          },
        },
      },
    });

    const usersBySubId = new Map<
      string,
      Array<{ id: string; name?: string; email?: string; primaryRole: string }>
    >();
    for (const item of userProgresses) {
      const subSurveyActivityId = item.subSurveyActivityId;
      const user = item.user;
      if (!subSurveyActivityId) continue;
      if (!user?.id) continue;
      if (String(user.primaryRole) !== 'User') continue;
      if (!usersBySubId.has(subSurveyActivityId)) {
        usersBySubId.set(subSurveyActivityId, []);
      }
      usersBySubId.get(subSurveyActivityId)!.push({
        id: user.id,
        name: user.name ?? '',
        email: user.email ?? '',
        primaryRole: user.primaryRole,
      });
    }

    const pad2 = (n: number) => String(n).padStart(2, '0');

    return visibleSubs.map((s) => {
      const reportMonth = this.getActivityReportMonth(s);
      const reportYear = this.getActivityReportYear(s);
      const monthKey = `${reportYear}-${pad2(reportMonth)}`;
      const staffUsers = (usersBySubId.get(s.id) ?? []).sort((a, b) =>
        String(a?.name ?? '').localeCompare(String(b?.name ?? ''), 'id'),
      );

      return {
        month: monthKey,
        subSurveyActivityId: s.id,
        subSurveyName: s.name ?? '-',
        subSurveySlug: s.slug,
        surveyActivitySlug: s.surveyActivity?.slug ?? '',
        startDate: s.startDate,
        endDate: s.endDate,
        staffCount: staffUsers.length,
        staffUsers,
      };
    });
  }

  async getStaffYearlyExport(year: number) {
    const from = new Date(year, 0, 1);
    const to = new Date(year, 11, 31, 23, 59, 59, 999);

    const pad2 = (n: number) => String(n).padStart(2, '0');

    const ups = await this.prisma.userProgress.findMany({
      where: {
        subSurveyActivity: {
          // include activities that overlap the given year (not only those starting within the year)
          startDate: { lte: to },
          endDate: { gte: from },
        },
      },
      select: {
        userId: true,
        subSurveyActivityId: true,

        totalAssigned: true,
        submitCount: true,
        approvedCount: true,
        rejectedCount: true,
        blockCount: true,
        docsBill: true,

        user: {
          select: {
            name: true,
            limit_bill: true,
          },
        },
        district: {
          select: { name: true },
        },
        subSurveyActivity: {
          select: {
            id: true,
            name: true,
            activityType: true,
            startDate: true,
          },
        },
      },
      orderBy: [{ subSurveyActivity: { startDate: 'asc' } }],
    });

    return ups.map((r) => {
      const sd = r.subSurveyActivity?.startDate ?? null;

      const month =
        sd != null
          ? `${sd.getFullYear()}-${pad2(sd.getMonth() + 1)}`
          : `${year}-01`;

      return {
        userId: r.userId,
        userName: r.user?.name ?? '-',
        userLimitBill: r.user?.limit_bill ?? null,

        subSurveyActivityId: r.subSurveyActivityId,
        subSurveyName: r.subSurveyActivity?.name ?? '-',
        activityType: r.subSurveyActivity?.activityType ?? null,

        startDate: sd,
        month,

        districtName: r.district?.name ?? null,

        blockCount: r.blockCount ?? 0,
        totalAssigned: r.totalAssigned ?? 0,
        submitCount: r.submitCount ?? 0,
        approvedCount: r.approvedCount ?? 0,
        rejectedCount: r.rejectedCount ?? 0,

        docsBill: r.docsBill ?? 0,
      };
    });
  }

  async allDistricts() {
    return this.prisma.district.findMany();
  }

  async createContentIssue(input: CreateContentIssueDto) {
    return this.prisma.contentIssue.create({
      data: {
        content: input.content,
        reporterId: input.reporterId,
        subSurveyActivityId: input.subSurveyActivityId,
        issueStatus: input.issueStatus ?? IssueStatus.Waiting,
      },
      include: {
        reporter: true,
        subSurveyActivity: true,
        IssueComment: true,
      },
    });
  }

  async getContentIssueById(id: string) {
    const issue = await this.prisma.contentIssue.findUnique({
      where: { id },
      include: {
        reporter: true,
        subSurveyActivity: true,
        IssueComment: {
          include: { user: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!issue) throw new NotFoundException('ContentIssue not found');
    return issue;
  }

  async listContentIssues(params?: {
    subSurveyActivityId?: string;
    status?: IssueStatus;
    search?: string;
    skip?: number;
    take?: number;
  }) {
    const { subSurveyActivityId, status, search, skip, take } = params ?? {};
    return this.prisma.contentIssue.findMany({
      where: {
        subSurveyActivityId: subSurveyActivityId ?? undefined,
        issueStatus: status ?? undefined,
        ...(search
          ? {
              OR: [
                { content: { contains: search, mode: 'insensitive' } },
                {
                  reporter: {
                    is: { name: { contains: search, mode: 'insensitive' } },
                  },
                },
              ],
            }
          : {}),
      },
      orderBy: { updatedAt: 'desc' },
      skip,
      take,
      include: {
        reporter: true,
        subSurveyActivity: true,
        IssueComment: {
          include: { user: true },
          orderBy: { createdAt: 'asc' },
        },
        _count: { select: { IssueComment: true } },
      },
    });
  }

  async updateContentIssue(input: UpdateContentIssueDto) {
    const cleaned = Object.fromEntries(
      Object.entries(input).filter(([k, v]) => k !== 'id' && v != null),
    );

    return this.prisma.contentIssue.update({
      where: { id: input.id },
      data: cleaned,
      include: {
        reporter: true,
        subSurveyActivity: true,
        _count: { select: { IssueComment: true } },
      },
    });
  }

  async addIssueComment(input: createIssueCommentDto) {
    await this.ensureIssueExists(input.contentId);

    const comment = await this.prisma.issueComment.create({
      data: {
        message: input.message,
        contentId: input.contentId,
        userId: input.userId,
        subSurveyActivityId: input.subSurveyActivityId,
      },
      include: { user: true, content: true, subSurveyActivity: true },
    });

    await this.prisma.contentIssue.update({
      where: { id: input.contentId },
      data: { updatedAt: new Date() },
    });

    return comment;
  }

  async updateIssueComment(input: updateIssueCommentDto) {
    await this.ensureCommentExists(input.id);
    return this.prisma.issueComment.update({
      where: { id: input.id },
      data: { message: input.message },
      include: { user: true, content: true, subSurveyActivity: true },
    });
  }

  async listIssueCommentsByContent(contentId: string) {
    return this.prisma.issueComment.findMany({
      where: { contentId },
      orderBy: { createdAt: 'asc' },
      include: { user: true, subSurveyActivity: true },
    });
  }

  private async ensureIssueExists(id: string) {
    const exists = await this.prisma.contentIssue.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('ContentIssue not found');
  }

  private async ensureCommentExists(id: string) {
    const exists = await this.prisma.issueComment.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('IssueComment not found');
  }

  async teamDeletionPreview(id:string, actorId:string) {
    return (await deletionPlan(this.prisma,id,true,actorId)).plan;
  }
  async activityDeletionPreview(id:string,actorId:string){
    return (await deletionPlan(this.prisma,id,false,actorId)).plan;
  }
  deleteSurveyActivity({id}:{id:string},revision:string,actorId:string){
    return this.deleteScope(id,true,actorId,revision);
  }
  deleteSubSurveyActivity({id}:{id:string},actorId:string,revision?:string){
    return this.deleteScope(id,false,actorId,revision);
  }
  private async deleteScope(id:string,team:boolean,actorId:string,revision?:string){
    if(!revision)throw new BadRequestException('Buka rincian penghapusan terlebih dahulu. Data belum dikonfirmasi.');
    return this.prisma.$transaction(async tx=>{
      if(team){
        await tx.$queryRaw`SELECT id FROM "SurveyActivity" WHERE id=${id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "Iki" WHERE "teamId"=${id} ORDER BY id FOR UPDATE`;
        await tx.$queryRaw`SELECT e.id FROM "EmployeeIki" e JOIN "Iki" i ON i.id=e."ikiId" WHERE i."teamId"=${id} FOR UPDATE OF e`;
        await tx.$queryRaw`SELECT r.quarter FROM "QuarterlyPerformance" r JOIN "Iki" i ON i.id=r."ikiId" WHERE i."teamId"=${id} FOR UPDATE OF r`;
      }
      const scope=team?Prisma.sql`"surveyActivityId"=${id}`:Prisma.sql`id=${id}`;
      await tx.$queryRaw`SELECT id FROM "SubSurveyActivity" WHERE ${scope} ORDER BY id FOR UPDATE`;
      const selected=Prisma.sql`SELECT id FROM "SubSurveyActivity" WHERE ${scope}`;
      await tx.$queryRaw`SELECT "activityId" FROM "ActivityPhotos" WHERE "activityId" IN (${selected}) FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "UserProgress" WHERE "subSurveyActivityId" IN (${selected}) FOR UPDATE`;
      await tx.$queryRaw`SELECT s.id FROM "UserSample" s JOIN "UserProgress" p ON p.id=s."userProgressId" WHERE p."subSurveyActivityId" IN (${selected}) FOR UPDATE OF s`;
      await tx.$queryRaw`SELECT id FROM "JobLetter" WHERE "subSurveyActivityId" IN (${selected}) FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "SubmitSPJ" WHERE "subSurveyActivityId" IN (${selected}) FOR UPDATE`;
      const {plan,notificationWhere,activityIds,ikiIds,files}=await deletionPlan(tx,id,team,actorId);
      checkPlan(plan,revision);
      if(activityIds.length){
        await this.snapshotBeforeLateEntry(tx,activityIds);
        const where={subSurveyActivityId:{in:activityIds}};
        await tx.notification.deleteMany({where:notificationWhere});
        await tx.issueComment.deleteMany({where});
        await tx.contentIssue.deleteMany({where});
        await tx.jobLetter.deleteMany({where});
        await tx.submitSPJ.deleteMany({where});
        await tx.userProgress.deleteMany({where});
        const deleted=await tx.subSurveyActivity.deleteMany({where:{id:{in:activityIds},...(team?{surveyActivityId:id,status:'SELESAI' as const}:{})}});
        if(deleted.count!==activityIds.length)throw new BadRequestException('Kegiatan berubah. Periksa kembali.');
      }
      if(team){
        if(ikiIds.length){
          const where={ikiId:{in:ikiIds}};
          await tx.quarterlyPerformance.deleteMany({where});
          await tx.employeeIki.deleteMany({where});
          await tx.iki.deleteMany({where:{id:{in:ikiIds},teamId:id}});
        }
        const deleted=await tx.surveyActivity.deleteMany({where:{id,SubSurveyActivity:{none:{}},indicators:{none:{}}}});
        if(deleted.count!==1)throw new BadRequestException('Tim berubah. Periksa kembali.');
      }
      for(const file of files){
        await this.storage.removeActivityDocuments(file.id,file.letters,file.spjs);
        await purgeActivityPhotos(supabase,file);
      }
      return {success:true,message:(team?'Tim':'Kegiatan')+' dan data terkait berhasil dihapus.'};
    },{timeout:120000});
  }

  async deleteUserSurveyProgress({ id }: { id: string }) {
    const up = await this.prisma.userProgress.findUnique({ where: { id } });
    if (!up) throw new NotFoundException('UserProgress tidak ditemukan');
    const samplePhotos = await this.prisma.userSample.findMany({
      where: { userProgressId: id },
      select: { photoPath: true },
    });
    await this.storage.removeSampleFiles(samplePhotos.map((x) => x.photoPath));
    await this.prisma.$transaction(async (tx) => {
      await this.snapshotBeforeLateEntry(tx, up.subSurveyActivityId);
      await tx.userProgress.delete({ where: { id } });
    });
    return { success: true, message: 'Petugas sudah dihapus.' };
  }

  async deleteJobLetter({ id }: { id: string }) {
    const jl = await this.prisma.jobLetter.findUnique({ where: { id } });
    if (!jl) throw new NotFoundException('JobLetter tidak ditemukan');

    await this.storage.removeJobLetterFiles([
      (jl as any).eviLetterPath,
      jl.eviFieldUrl,
      jl.eviSTUrl,
    ]);

    await this.prisma.jobLetter.delete({ where: { id } });
    return { success: true, message: 'Surat Tugas dan file sudah terhapus.' };
  }

  async deleteSubmitSPJ({ id }: { id: string }) {
    const spj = await this.prisma.submitSPJ.findUnique({ where: { id } });
    if (!spj) throw new NotFoundException('SubmitSPJ tidak ditemukan');

    await this.storage.removeSpjFiles([spj.eviDocumentPath]);

    await this.prisma.submitSPJ.delete({ where: { id } });
    return {
      success: true,
      message: 'Pengajuan Honor dan file sudah terhapus.',
    };
  }

  async bulkImportUserProgressFromFile(fileBuffer: Buffer): Promise<{
    insertedPetugas: number;
    updatedPetugas: number;
    insertedPengawas: number;
    updatedPengawas: number;
    errors: { rowIndex: number; message: string }[];
  }> {
    const workbook = XLSX.read(fileBuffer, { type: 'buffer' });

    // ============ BACA SHEET PETUGAS ============
    const petugasSheetName =
      workbook.SheetNames.find((n) => n === 'UPLOAD_PETUGAS') ??
      workbook.SheetNames[0];

    const sheetPetugas = workbook.Sheets[petugasSheetName];
    const petugasRows: any[] = XLSX.utils.sheet_to_json(sheetPetugas, {
      defval: '',
    });

    // ============ BACA SHEET SAMPEL (JIKA ADA) ============
    const sampleSheetName = workbook.SheetNames.find(
      (n) => n === 'UPLOAD_SAMPEL',
    );

    let sampleRows: any[] = [];
    if (sampleSheetName) {
      const sheetSamples = workbook.Sheets[sampleSheetName];
      sampleRows = XLSX.utils.sheet_to_json(sheetSamples, { defval: '' });
    }

    type ImportedSample = {
      nus: string;
      identity: string;
      cacahStatus?: string;
      approvalStatus?: string;
      geoLat?: number | null;
      geoLng?: number | null;
    };

    const samplesByNoPetugas = new Map<
      string,
      {
        nus: string;
        identity: string;
        cacahStatus?: string;
        approvalStatus?: string;
        geoLat?: number | null;
        geoLng?: number | null;
      }[]
    >();

    for (const r of sampleRows) {
      const noPetugas = String(r['Nomor Petugas'] || '').trim();
      if (!noPetugas) continue;

      const nus = String(r['NUS'] ?? r['nus'] ?? '').trim();
      const identity = String(
        r['Identitas Sampel'] ?? r['identity'] ?? '',
      ).trim();
      const cacahStatus = String(
        r['Status Cacah'] ?? r['cacahStatus'] ?? '',
      ).trim();
      const approvalStatus = String(
        r['Status Approval'] ?? r['approvalStatus'] ?? '',
      ).trim();
      const geoLatRaw = String(r['GeoLat'] ?? r['geoLat'] ?? '').trim();
      const geoLngRaw = String(r['GeoLng'] ?? r['geoLng'] ?? '').trim();

      const geoLat = geoLatRaw ? Number(geoLatRaw) : null;
      const geoLng = geoLngRaw ? Number(geoLngRaw) : null;

      if (!samplesByNoPetugas.has(noPetugas)) {
        samplesByNoPetugas.set(noPetugas, []);
      }

      samplesByNoPetugas.get(noPetugas)!.push({
        nus,
        identity,
        cacahStatus,
        approvalStatus,
        geoLat: isNaN(geoLat as any) ? null : geoLat,
        geoLng: isNaN(geoLng as any) ? null : geoLng,
      });
    }

    // ============ COUNTER DAN ERROR ============

    let insertedPetugas = 0;
    let updatedPetugas = 0;
    let insertedPengawas = 0;
    let updatedPengawas = 0;
    const errors: { rowIndex: number; message: string }[] = [];

    const looksLikeFormula = (v: any) =>
      typeof v === 'string' && v.trim().startsWith('=');

    const parseOptionalSampleCount = (raw: any): number | null => {
      if (raw === null || raw === undefined) return null;
      const s = String(raw).trim();
      if (!s) return null;

      const n = Number(s);
      if (!Number.isSafeInteger(n) || n < 0) {
        throw new Error('Jumlah Sampel harus berupa angka >= 0.');
      }

      return Math.floor(n);
    };

    const buildGeneratedSamples = (count: number): ImportedSample[] =>
      Array.from({ length: count }).map((_, idx) => ({
        nus: String(idx + 1).padStart(3, '0'),
        identity: '',
        cacahStatus: 'Belum_Cacah',
        approvalStatus: 'Menunggu',
        geoLat: null,
        geoLng: null,
      }));

    const mapSamplesForCreate = (items: ImportedSample[]) =>
      items.map((s, idx) => ({
        nus:
          s.nus && s.nus.trim()
            ? s.nus.trim()
            : String(idx + 1).padStart(3, '0'),
        identity: s.identity ?? '',
        cacahStatus: (s.cacahStatus || 'Belum_Cacah') as CacahStatus,
        approvalStatus: (s.approvalStatus || 'Menunggu') as AgreeState,
        geoLat: s.geoLat ?? null,
        geoLng: s.geoLng ?? null,
      }));

    // ============ LOOP PER BARIS PETUGAS ============

    for (let i = 0; i < petugasRows.length; i++) {
      const r = petugasRows[i];
      const rowIndex = (r.__rowNum__ ?? (i+1)) + 1;

      try {
        const noPetugas = String(r['Nomor Petugas'] || '').trim();
        const subSurveyActivityId = String(r['Id Kegiatan'] || '').trim();
        const userId = String(r['Id Petugas'] || '').trim();
        const superVisorId = String(r['Id Pengawas'] || '').trim() || null;

        if (!noPetugas) throw new Error('Nomor Petugas wajib.');
        if(userId===superVisorId)throw new Error('Petugas dan pengawas harus berbeda.');
        if (!subSurveyActivityId) throw new Error('subSurveyActivityId wajib.');
        if (!userId) throw new Error('userId (petugas) wajib.');

        const districtId = String(r['Id Kecamatan'] || '').trim() || null;
        const villageId = String(r['Id Desa'] || '').trim() || null;
        const blockCount = String(r['Nama Blok'] || '').trim() || null;
        const sampleCount = parseOptionalSampleCount(r['Jumlah Sampel']);

        const docsBillPetugas =
          String(r['Honor Petugas'] || r.docsBill || '').trim() || '0';
        const docsBillPengawas =
          String(r['Honor Pengawas'] || '').trim() || '0';

        if (
          looksLikeFormula(subSurveyActivityId) ||
          looksLikeFormula(userId) ||
          looksLikeFormula(superVisorId) ||
          looksLikeFormula(districtId) ||
          looksLikeFormula(villageId)
        ) {
          throw new Error(
            'Ada kolom berisi formula Excel (=VLOOKUP...). Ubah jadi values dulu (copy → paste values) sebelum upload.',
          );
        }

        if(![docsBillPetugas,docsBillPengawas].every(v=>/^\d+$/.test(v)&&Number.isSafeInteger(Number(v))))throw new Error('Honor harus berupa rupiah bulat dan tidak negatif.');
        if(!superVisorId && Number(docsBillPengawas))throw new Error('Pengawas belum dipilih.');
        const samplesFromSheet = samplesByNoPetugas.get(noPetugas) ?? [];
        const samplesForThisPetugas: ImportedSample[] =
          samplesFromSheet.length > 0
            ? samplesFromSheet
            : sampleCount !== null
              ? buildGeneratedSamples(sampleCount)
              : [];

        // ============ TRANSAKSI PER PETUGAS ============

        const rowResult = await this.prisma.$transaction(async (tx) => {
          const subs = await tx.subSurveyActivity.findUnique({
            where: { id: subSurveyActivityId },
            select: { id: true, status: true, endDate: true },
          });
          if (!subs) {
            throw new Error(
              `subSurveyActivityId tidak ditemukan: ${subSurveyActivityId}`,
            );
          }

          // const now = new Date();
          // const endDate = new Date(subs.endDate);
          // if (subs.status === 'SELESAI' || endDate.getTime() < now.getTime()) {
          if (subs.status === 'SELESAI') {
            throw new Error(
              'Kegiatan sudah selesai. Tidak bisa menambah petugas/pengawas.',
            );
          }

          const petugas = await tx.user.findUnique({
            where: { id: userId },
            select: { id: true },
          });
          if (!petugas) {
            throw new Error(`userId petugas tidak ditemukan: ${userId}`);
          }

          if (superVisorId) {
            const sup = await tx.user.findUnique({
              where: { id: superVisorId },
              select: { id: true },
            });
            if (!sup) {
              throw new Error(`superVisorId tidak ditemukan: ${superVisorId}`);
            }
          }

          if (districtId) {
            const d = await tx.district.findUnique({
              where: { id: districtId },
              select: { id: true },
            });
            if (!d) {
              throw new Error(`districtId tidak ditemukan: ${districtId}`);
            }
          }

          if (villageId) {
            const v = await tx.village.findUnique({
              where: { id: villageId },
              select: { id: true, districtId: true },
            });
            if (!v) {
              throw new Error(`villageId tidak ditemukan: ${villageId}`);
            }
            if (districtId && v.districtId !== districtId) {
              throw new Error(
                'villageId tidak sesuai districtId (desa bukan turunan kecamatan).',
              );
            }
          }

          let petugasInserted = 0;
          let petugasUpdated = 0;
          let pengawasInserted = 0;
          let pengawasUpdated = 0;

          const existingPetugas = await tx.userProgress.findFirst({
            where: {
              userId,
              subSurveyActivityId,
              progressRole: 'PETUGAS',
              blockCount,
            },
            select: { id: true, docsBill: true },
          });

          if (existingPetugas) {
            throw new Error(
              'Data petugas untuk kombinasi petugas + kegiatan + blok sudah ada. Upload hanya untuk penambahan data baru.',
            );
          }

          await this.snapshotBeforeLateEntry(tx, subSurveyActivityId);
          let userProgressId: string | null = null;
          {
            const nextPetugasBill = this.parseMoney(docsBillPetugas);
            await this.assertMonthlyBillLimit(tx, {
              userId,
              subSurveyActivityId,
              addAmount: nextPetugasBill,
            });
            const created = await tx.userProgress.create({
              data: {
                userId,
                subSurveyActivityId,
                progressRole: 'PETUGAS',
                superVisorId,
                districtId,
                villageId,
                blockCount,
                docsBill: docsBillPetugas,
                totalAssigned: samplesForThisPetugas.length,
                submitCount: samplesForThisPetugas.filter(s=>s.cacahStatus==='Selesai').length,
                approvedCount: samplesForThisPetugas.filter(s=>s.approvalStatus==='Disetujui').length,
                rejectedCount: samplesForThisPetugas.filter(s=>s.approvalStatus==='Ditolak').length,
                samples:
                  samplesForThisPetugas.length > 0
                    ? {
                        create: mapSamplesForCreate(samplesForThisPetugas),
                      }
                    : undefined,
              },
              select: { id: true },
            });

            userProgressId = created.id;
            petugasInserted++;
          }

          // ====== PENGAWAS (tanpa sampel) ======
          if (superVisorId) {
            const existingSup = await tx.userProgress.findFirst({
              where: {
                userId: superVisorId,
                subSurveyActivityId,
                progressRole: 'PENGAWAS',
                blockCount,
              },
              select: { id: true, docsBill: true },
            });

            if (!existingSup) {
              const nextSupBill = this.parseMoney(docsBillPengawas);
              await this.assertMonthlyBillLimit(tx, {
                userId: superVisorId,
                subSurveyActivityId,
                addAmount: nextSupBill,
              });
              await tx.userProgress.create({
                data: {
                  userId: superVisorId,
                  subSurveyActivityId,
                  progressRole: 'PENGAWAS',
                  superVisorId: null,
                  districtId,
                  villageId,
                  blockCount,
                  docsBill: docsBillPengawas,
                  totalAssigned: 0,
                  submitCount: 0,
                  approvedCount: 0,
                  rejectedCount: 0,
                },
              });
              pengawasInserted++;
            } else {
              pengawasUpdated += 0;
            }
          }

          return {
            petugasInserted,
            petugasUpdated,
            pengawasInserted,
            pengawasUpdated,
          };
        });

        insertedPetugas += rowResult.petugasInserted;
        updatedPetugas += rowResult.petugasUpdated;
        insertedPengawas += rowResult.pengawasInserted;
        updatedPengawas += rowResult.pengawasUpdated;
      } catch (e: any) {
        errors.push({ rowIndex, message: e?.message ?? 'Row error' });
      }
    }

    return {
      insertedPetugas,
      updatedPetugas,
      insertedPengawas,
      updatedPengawas,
      errors,
    };
  }

  async getMitraBulananExport(year: number, month?: number) {
    const selectedMonth = month;
    const hasMonth = typeof month === 'number' && month >= 1 && month <= 12;
    const numbers = await this.documentNumbers(year);
    const bastOnly = new Map<string, any>();
    const rows = await this.prisma.userProgress.findMany({
      where: {
        progressRole: { in: ['PETUGAS', 'PENGAWAS'] },
        user: {
          primaryRole: 'User',
        },
        subSurveyActivity: {
          startDate: { lt: new Date(year + 1, 0, 1) },
          endDate: { gte: new Date(year - 1, 0, 1) }, // Include prior-year activities handed over this year.
        },
      },
      select: {
        userId: true,
        subSurveyActivityId: true,
        totalAssigned: true,
        docsBill: true,
        blockCount: true,
        user: {
          select: {
            id: true,
            name: true,
            job_name: true,
            limit_bill: true,
            district: { select: { name: true, city: true } },
            roles: true,
            primaryRole: true,
          },
        },
        subSurveyActivity: {
          select: {
            name: true,
            startDate: true,
            endDate: true,
            handoverMonth: true,
            spkHandoverMonth: true,
            bastHandoverMonth: true,
            sampleType: true,
            priceCompareUnit: true,
            unitWorkPrice: true,
            budgetCode: true,
            surveyActivity: {
              select: {
                chief: { select: { name: true } },
              },
            },
          },
        },
      },
      orderBy: [
        { subSurveyActivity: { startDate: 'asc' } },
        { user: { name: 'asc' } },
      ],
    });

    const dipa = 'DIPA BPS Kabupaten Muara Enim';

    const out: any[] = [];
    const map = new Map<string, any>();

    const normBlock = (v: any): string => {
      const s = String(v ?? '').trim();
      return s;
    };

    for (const r of rows) {
      const primaryRole = String(r.user?.primaryRole ?? '');
      if (primaryRole !== 'User') continue;
      const ssa = r.subSurveyActivity;
      if (!ssa?.startDate) continue;

      const rowYear = this.getActivityReportYear(ssa, 'SPK');
      const month = this.getActivityReportMonth(ssa, 'SPK');
      const bastYear = this.getActivityReportYear(ssa, 'BAST');
      const bastMonth = this.getActivityReportMonth(ssa, 'BAST');
      if (bastYear === year && (!hasMonth || bastMonth === selectedMonth)) {
        const bk = memberKey(bastMonth, r.userId);
        if (!bastOnly.has(bk))
          bastOnly.set(bk, {
            userId: r.userId,
            name: r.user.name,
            job_name: r.user.job_name,
            district: r.user.district?.name,
            city: r.user.district?.city,
            primaryRole,
            month: bastMonth,
            year,
            codeOnly: true,
            subsurveyactivity: 'BAST',
            startDate: ssa.startDate,
            endDate: ssa.endDate,
            totalAssigned: 0,
            docsBill: 0,
            sampleType: '',
            priceCompareUnit: '',
            dipa,
          });
      }
      if (rowYear !== year || (hasMonth && month !== selectedMonth)) continue;
      const key = `${rowYear}||${month}||${r.userId}||${r.subSurveyActivityId}`;

      const compare = String(ssa?.priceCompareUnit ?? 'SAMPEL');
      const bill = this.parseMoney(r.docsBill);

      const existing = map.get(key);
      if (!existing) {
        const row = {
          year: rowYear,
          month,
          spkYear: rowYear,
          spkMonth: month,
          bastYear,
          bastMonth,
          userId: r.userId,
          subSurveyActivityId: r.subSurveyActivityId,

          name: r.user?.name ?? '-',
          job_name: r.user?.job_name ?? null,
          district: r.user?.district?.name ?? null,
          city: r.user?.district?.city ?? null,

          subsurveyactivity: ssa?.name ?? '-',
          startDate: ssa.startDate,
          endDate: ssa.endDate ?? ssa.startDate,

          totalAssigned: 0,
          docsBill: bill,

          sampleType: ssa?.sampleType ?? '',
          priceCompareUnit: ssa?.priceCompareUnit ?? 'SAMPEL',
          unitWorkPrice: ssa?.unitWorkPrice ?? null,
          budgetCode: ssa?.budgetCode ?? null,
          limit_bill: this.parseMoney(r.user?.limit_bill),
          primaryRole,
          chiefName: ssa?.surveyActivity?.chief?.name ?? null,
          dipa,

          __blocks: new Set<string>(),
        };

        if (compare === 'BLOK') {
          const b = normBlock(r.blockCount);
          if (b) row.__blocks.add(b);
          row.totalAssigned = row.__blocks.size;
        } else {
          row.totalAssigned = Number(r.totalAssigned ?? 0) || 0;
        }

        map.set(key, row);
        out.push(row);
        continue;
      }

      if (compare === 'BLOK') {
        const b = normBlock(r.blockCount);
        if (b) existing.__blocks.add(b);
        existing.totalAssigned = existing.__blocks.size;
      } else {
        existing.totalAssigned += Number(r.totalAssigned ?? 0) || 0;
      }
      existing.docsBill = this.parseMoney(existing.docsBill) + bill;

      const end = (ssa.endDate ?? ssa.startDate).getTime();
      const curEnd = new Date(existing.endDate ?? existing.startDate).getTime();
      if (end > curEnd) existing.endDate = ssa.endDate ?? ssa.startDate;
    }

    // BAST tanpa SPK pada bulan ini hanya masuk daftar kode, tidak menambah honor.
    for (const r of out) {
      delete r.__blocks;
      bastOnly.delete(memberKey(r.month, r.userId));
    }
    out.push(...bastOnly.values());
    for (const r of out) {
      const n = numbers(r.userId, r.month);
      r.spkCode = r.codeOnly ? null : n.spkCode || null;
      r.bastCode = n.bastCode || null;
      r.spkNumber = r.codeOnly ? null : n.nomorSPK || null;
      r.bastNumber = n.nomorBAST || null;
    }
    return out.sort(
      (a, b) =>
        a.month - b.month ||
        Number(!!a.codeOnly) - Number(!!b.codeOnly) ||
        String(a.spkCode || a.bastCode).localeCompare(
          String(b.spkCode || b.bastCode),
          'id',
          { numeric: true },
        ) ||
        a.startDate.getTime() - b.startDate.getTime(),
    );
  }

  private processingPhotos = false;

  @Cron('*/15 * * * * *')
  async processPhotoArchives() {
    if (this.processingPhotos) return;
    this.processingPhotos = true;
    try {
      await processQueue(this.prisma,supabase);
    } finally {
      this.processingPhotos = false;
    }
  }

  requestPhotoArchive(id:string, actor:string) {
    return requestArchive(this.prisma,supabase,id,actor);
  }

  deleteOriginalPhotos(id:string, actor:string, digest:string) {
    return deleteOriginals(this.prisma,supabase,id,actor,digest);
  }

  deletePhotoArchive(id:string,actor:string,digest:string,driveConfirmed:boolean) {
    return deleteArchive(this.prisma,supabase,id,actor,digest,driveConfirmed);
  }

  downloadPhotos(id:string,actor:string) {
    return downloadActivity(this.prisma,supabase,id,actor);
  }

  private normalizeMonthOrNull(value: any): number | null {
    const month = Number(value ?? 0);
    return Number.isInteger(month) && month >= 1 && month <= 12 ? month : null;
  }

  private getActivityReportMonth(
    activity: {
      startDate: Date;
      handoverMonth?: number | null;
      spkHandoverMonth?: number | null;
      bastHandoverMonth?: number | null;
    },
    docType: 'SPK' | 'BAST' = 'SPK',
  ) {
    const rawMonth =
      docType === 'BAST'
        ? (activity?.bastHandoverMonth ??
          activity?.spkHandoverMonth ??
          activity?.handoverMonth)
        : (activity?.spkHandoverMonth ?? activity?.handoverMonth);
    const hm = Number(rawMonth ?? 0);
    if (Number.isInteger(hm) && hm >= 1 && hm <= 12) return hm;
    return new Date(activity.startDate).getMonth() + 1;
  }

  private getActivityReportYear(
    activity: {
      startDate: Date;
      endDate?: Date | null;
      handoverMonth?: number | null;
      spkHandoverMonth?: number | null;
      bastHandoverMonth?: number | null;
    },
    docType: 'SPK' | 'BAST' = 'SPK',
  ) {
    const start = new Date(activity.startDate);
    const end = new Date(activity.endDate ?? activity.startDate);
    const hm = this.getActivityReportMonth(activity, docType);

    if (!Number.isInteger(hm) || hm < 1 || hm > 12) {
      return start.getFullYear();
    }

    for (let y = start.getFullYear(); y <= end.getFullYear(); y += 1) {
      const firstMonth = y === start.getFullYear() ? start.getMonth() + 1 : 1;
      const lastMonth = y === end.getFullYear() ? end.getMonth() + 1 : 12;
      if (hm >= firstMonth && hm <= lastMonth) return y;
    }

    // A December activity may finish before its explicit January handover.
    if (
      docType === 'BAST' &&
      activity.bastHandoverMonth === hm &&
      hm < start.getMonth() + 1
    ) {
      return start.getFullYear() + 1;
    }
    return start.getFullYear();
  }

  private activityMatchesReportPeriod(
    activity: {
      startDate: Date;
      endDate?: Date | null;
      handoverMonth?: number | null;
      spkHandoverMonth?: number | null;
      bastHandoverMonth?: number | null;
    },
    month: number | undefined,
    year: number,
    docType: 'SPK' | 'BAST' = 'SPK',
  ) {
    const reportYear = this.getActivityReportYear(activity, docType);
    if (reportYear !== year) return false;
    if (typeof month !== 'number') return true;
    return this.getActivityReportMonth(activity, docType) === month;
  }

  private activityMatchesAnyMonthlyDocPeriod(
    activity: {
      startDate: Date;
      endDate?: Date | null;
      handoverMonth?: number | null;
      spkHandoverMonth?: number | null;
      bastHandoverMonth?: number | null;
    },
    month: number,
    year: number,
  ) {
    return (
      this.activityMatchesReportPeriod(activity, month, year, 'SPK') ||
      this.activityMatchesReportPeriod(activity, month, year, 'BAST')
    );
  }

  private async getMonthlyBastPeriodForUser(
    userId: string,
    spkMonth: number,
    spkYear: number,
  ) {
    const rows = await this.prisma.userProgress.findMany({
      where: {
        userId,
        progressRole: { in: ['PETUGAS', 'PENGAWAS'] },
        user: { primaryRole: 'User' },
        subSurveyActivity: {
          startDate: { lte: new Date(spkYear, 11, 31, 23, 59, 59, 999) },
          endDate: { gte: new Date(spkYear, 0, 1) },
        },
      },
      select: {
        subSurveyActivity: {
          select: {
            startDate: true,
            endDate: true,
            handoverMonth: true,
            spkHandoverMonth: true,
            bastHandoverMonth: true,
          },
        },
      },
    });

    const periods = rows
      .map((r) => r.subSurveyActivity)
      .filter(Boolean)
      .filter((activity) =>
        this.activityMatchesReportPeriod(
          activity as any,
          spkMonth,
          spkYear,
          'SPK',
        ),
      )
      .map((activity) => ({
        month: this.getActivityReportMonth(activity as any, 'BAST'),
        year: this.getActivityReportYear(activity as any, 'BAST'),
      }))
      .sort((a, b) => a.year * 100 + a.month - (b.year * 100 + b.month));

    return periods[0] ?? { month: spkMonth, year: spkYear };
  }

  private parseMoney(input?: string | number | null): number {
    if (input === null || input === undefined) return 0;

    if (typeof input === 'number') return Number.isFinite(input) ? input : 0;

    let s = String(input).trim();
    if (!s) return 0;

    let negative = false;
    if (s.startsWith('(') && s.endsWith(')')) {
      negative = true;
      s = s.slice(1, -1).trim();
    }

    s = s.replace(/\s+/g, '');
    s = s.replace(/[^0-9.,-]/g, '');

    if (s.startsWith('-')) {
      negative = true;
      s = s.slice(1);
    }
    s = s.replace(/-/g, '');

    if (!s) return 0;
    // Nilai rupiah bisa berupa angka mentah atau berformat ribuan.
    if (/^\d{1,3}(?:\.\d{3})+$/.test(s) || /^\d{1,3}(?:,\d{3})+$/.test(s)) {
      s = s.replace(/[.,]/g, '');
    }

    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');

    let decSep: '.' | ',' | null = null;
    if (lastDot === -1 && lastComma === -1) {
      decSep = null;
    } else if (lastDot > lastComma) {
      decSep = '.';
    } else {
      decSep = ',';
    }

    let intPart = s;
    let fracPart = '';

    if (decSep) {
      const idx = decSep === '.' ? lastDot : lastComma;
      intPart = s.slice(0, idx);
      fracPart = s.slice(idx + 1);
    }

    intPart = intPart.replace(/[.,]/g, '');
    fracPart = fracPart.replace(/[.,]/g, '');

    if (!/\d/.test(intPart) && !/\d/.test(fracPart)) return 0;

    const normalized = fracPart
      ? `${intPart || '0'}.${fracPart}`
      : intPart || '0';
    const n = Number(normalized);

    if (!Number.isFinite(n)) return 0;
    return negative ? -n : n;
  }

  async getMonthlyStaffDocPreview(userId: string, month: number, year: number) {
    await this.prisma.monthlyAdminDocRecap.findUnique({
      where: { userId_year_month: { userId, year, month } },
      include: {
        items: { select: { subSurveyActivityId: true } },
      },
    });

    // An activity may have ended last year and have a BAST in this one.
    const yearStart = new Date(year - 1, 0, 1);
    const yearEnd = new Date(year, 11, 31, 23, 59, 59, 999);

    const progresses = await this.prisma.userProgress.findMany({
      where: {
        userId,
        progressRole: { in: ['PETUGAS', 'PENGAWAS'] },
        user: {
          primaryRole: 'User',
        },
        subSurveyActivity: {
          startDate: { lte: yearEnd },
          endDate: { gte: yearStart },
        },
      },
      select: {
        id: true,
        subSurveyActivityId: true,
        progressRole: true,
        docsBill: true,
        subSurveyActivity: {
          select: {
            id: true,
            name: true,
            startDate: true,
            endDate: true,
            handoverMonth: true,
            spkHandoverMonth: true,
            bastHandoverMonth: true,
            budgetCode: true,
            unitWorkPrice: true,
          },
        },
        _count: { select: { samples: true } },
      },
    });

    const supervisedPetugas = await this.prisma.userProgress.findMany({
      where: {
        superVisorId: userId,
        progressRole: 'PETUGAS',
        user: {
          primaryRole: 'User',
        },
        subSurveyActivity: {
          startDate: { lte: yearEnd },
          endDate: { gte: yearStart },
        },
      },
      select: {
        subSurveyActivityId: true,
        subSurveyActivity: {
          select: {
            startDate: true,
            endDate: true,
            handoverMonth: true,
            spkHandoverMonth: true,
            bastHandoverMonth: true,
          },
        },
        _count: { select: { samples: true } },
      },
    });

    const supervisedDocsBySSA = new Map<string, number>();
    for (const x of supervisedPetugas) {
      const ssaId = x.subSurveyActivityId;
      if (!ssaId) continue;
      if (!x.subSurveyActivity) continue;
      if (
        !this.activityMatchesAnyMonthlyDocPeriod(
          x.subSurveyActivity,
          month,
          year,
        )
      ) {
        continue;
      }
      supervisedDocsBySSA.set(
        ssaId,
        (supervisedDocsBySSA.get(ssaId) ?? 0) + (x._count?.samples ?? 0),
      );
    }

    const map = new Map<
      string,
      {
        subSurveyActivityId: string;
        activityName: string;
        startDate: Date;
        endDate: Date;
        totalDocs: number;
        totalHonor: number;
        unitCost: number;
        budgetCode?: string | null;
        spkMonth: number;
        spkYear: number;
        bastMonth: number;
        bastYear: number;
        spkEligible: boolean;
        bastEligible: boolean;
      }
    >();

    // Check the server clock in WIB on every preview and again at generation.
    const today = new Date();
    const periodClosed = month <= closedThrough(year, today);

    for (const p of progresses) {
      const ssa = p.subSurveyActivity;
      if (!ssa?.id) continue;
      if (!this.activityMatchesAnyMonthlyDocPeriod(ssa, month, year)) continue;

      const spkMonth = this.getActivityReportMonth(ssa, 'SPK');
      const spkYear = this.getActivityReportYear(ssa, 'SPK');
      const bastMonth = this.getActivityReportMonth(ssa, 'BAST');
      const bastYear = this.getActivityReportYear(ssa, 'BAST');
      const isSpkPeriod = spkYear === year && spkMonth === month;
      const isBastPeriod = bastYear === year && bastMonth === month;

      const spkEligible = isSpkPeriod && periodClosed;
      const bastEligible =
        isBastPeriod &&
        periodClosed &&
        ssa.endDate != null &&
        new Date(ssa.endDate).getTime() <= today.getTime();

      const key = ssa.id;
      const docs =
        p.progressRole === 'PENGAWAS'
          ? (supervisedDocsBySSA.get(ssa.id) ?? 0)
          : (p._count?.samples ?? 0);
      const unitCost = Number((ssa as any).unitWorkPrice ?? 0);
      const honor = unitCost * docs;

      const startInMonth = new Date(ssa.startDate);
      const endInMonth = new Date(ssa.endDate);

      const ssaBudget = ssa.budgetCode ?? null;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          subSurveyActivityId: ssa.id,
          activityName: ssa.name,
          startDate: startInMonth,
          endDate: endInMonth,
          totalDocs: docs,
          totalHonor: honor,
          unitCost,
          budgetCode: ssaBudget ?? (ssa as any).budgetCode ?? null,
          spkMonth,
          spkYear,
          bastMonth,
          bastYear,
          spkEligible,
          bastEligible,
        });
      } else {
        existing.totalDocs += docs;
        existing.totalHonor += honor;
        existing.spkEligible = existing.spkEligible || spkEligible;
        existing.bastEligible = existing.bastEligible || bastEligible;
        if (startInMonth < existing.startDate)
          existing.startDate = startInMonth;

        if (endInMonth > existing.endDate) existing.endDate = endInMonth;

        if (!existing.budgetCode) {
          existing.budgetCode = ssaBudget ?? (ssa as any).budgetCode ?? null;
        }
      }
    }

    const rows = Array.from(map.values()).map((x) => {
      const unitCost =
        x.totalDocs > 0 ? Number((x.totalHonor / x.totalDocs).toFixed(2)) : 0;
      const eligible = Boolean(x.spkEligible || x.bastEligible);

      return {
        ...x,
        eligible,
        spkEligible: Boolean(x.spkEligible),
        bastEligible: Boolean(x.bastEligible),
        includedSPK: Boolean(x.spkEligible),
        includedBAST: Boolean(x.bastEligible),
        included: eligible,
        unitCost,
      };
    });

    rows.sort((a, b) => {
      const aDoc = a.spkYear * 100 + a.spkMonth;
      const bDoc = b.spkYear * 100 + b.spkMonth;
      if (aDoc !== bDoc) return aDoc - bDoc;
      return a.activityName.localeCompare(b.activityName, 'id', {
        sensitivity: 'base',
      });
    });

    return rows;
  }

  private resolveTemplatePath(rel: string) {
    const candidates = [
      path.join(process.cwd(), 'apps', 'surveyact', 'templates', rel),
      path.join(
        process.cwd(),
        'servers',
        'apps',
        'surveyact',
        'templates',
        rel,
      ),
      path.join(__dirname, '..', 'templates', rel),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    throw new NotFoundException(`Template tidak ditemukan: ${rel}`);
  }

  private renderDocxTemplate(
    templateRelPath: string,
    data: Record<string, any>,
  ) {
    const p = this.resolveTemplatePath(templateRelPath);
    const content = fs.readFileSync(p);
    const zip = new PizZip(content);
    const doc = new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
    });
    doc.render(data);
    return doc.getZip().generate({ type: 'nodebuffer' }) as Buffer;
  }

  private async uploadAdminDoc(buffer: Buffer, filename: string) {
    const bucket = process.env.SUPABASE_ADMIN_DOC_BUCKET || 'admin-docs';
    const objectPath = `${new Date().getFullYear()}/${randomUUID()}-${filename}`;

    const { error } = await supabase.storage
      .from(bucket)
      .upload(objectPath, buffer, {
        upsert: true,
        contentType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });

    if (error) throw new BadRequestException(error.message);

    const signed = await supabase.storage
      .from(bucket)
      .createSignedUrl(objectPath, 60 * 60 * 24);
    if (!signed?.data?.signedUrl)
      throw new BadRequestException('Gagal membuat signed url');
    return signed.data.signedUrl;
  }

  private getMonthlyStaffDocTtlHours() {
    const raw = process.env.MONTHLY_STAFF_DOC_TTL_HOURS;
    const n = Number(raw);
    if (!raw) return 24;
    if (Number.isFinite(n) && n > 0) return n;
    return 24;
  }

  private async uploadMonthlyStaffDoc(buffer: Buffer, filename: string) {
    try {
      const bucket = 'monthly-staff-docs';
      const objectPath = `${new Date().getFullYear()}/${randomUUID()}-${filename}`;

      const res = await supabase.storage
        .from(bucket)
        .upload(objectPath, buffer, {
          upsert: true,
          contentType:
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        });

      if (res.error) {
        console.error('SUPABASE UPLOAD ERROR:', res.error);
        throw new BadRequestException(res.error.message);
      }

      const ttlHours = this.getMonthlyStaffDocTtlHours();
      const signed = await supabase.storage
        .from(bucket)
        .createSignedUrl(objectPath, Math.floor(ttlHours * 60 * 60));

      if (signed.error) {
        console.error('SUPABASE SIGN ERROR:', signed.error);
        throw new BadRequestException(signed.error.message);
      }

      if (!signed?.data?.signedUrl)
        throw new BadRequestException('Gagal membuat signed url');

      return {
        signedUrl: signed.data.signedUrl,
        bucket,
        objectPath,
        expiresAt: new Date(Date.now() + ttlHours * 60 * 60 * 1000),
      };
    } catch (e) {
      console.error('UPLOAD MONTHLY STAFF DOC FAILED:', e);
      throw e instanceof BadRequestException
        ? e
        : new BadRequestException(String((e as any)?.message ?? e));
    }
  }

  async generateMonthlyStaffDocs(input: {
    userId: string;
    month: number;
    year: number;
    ppkId: string;
    ppkName: string;
    ppkNip: string;
    nomorSPK?: string;
    nomorBAST?: string;
    spkDocDate: Date;
    bastDocDate: Date;
    pekerjaanPetugas?: string;
    desaTinggalPetugas?: string;
    rows: Array<{
      subSurveyActivityId: string;
      totalDocs: number;
      unitName?: string;
      included?: boolean;
      includedSPK?: boolean;
      includedBAST?: boolean;
    }>;
  }) {
    const built = await this.generateMonthlyStaffDocsBuffers(input);

    let spk: Awaited<ReturnType<typeof this.uploadMonthlyStaffDoc>> | null =
      null;
    let bast: Awaited<ReturnType<typeof this.uploadMonthlyStaffDoc>> | null =
      null;

    try {
      if (built.spkBuffer)
        spk = await this.uploadMonthlyStaffDoc(
          built.spkBuffer,
          built.spkFileName,
        );
      if (built.bastBuffer)
        bast = await this.uploadMonthlyStaffDoc(
          built.bastBuffer,
          built.bastFileName,
        );
      const data: Prisma.TempDocCreateManyInput[] = [];
      if (spk)
        data.push({
          bucket: spk.bucket,
          path: spk.objectPath,
          kind: 'SPK' as const,
          userId: input.userId,
          expiresAt: spk.expiresAt,
        });
      if (bast)
        data.push({
          bucket: bast.bucket,
          path: bast.objectPath,
          kind: 'BAST' as const,
          userId: input.userId,
          expiresAt: bast.expiresAt,
        });
      await this.prisma.tempDoc.createMany({ data });
      await this.upsertMonthlyAdminDocRecap({
        userId: input.userId,
        year: input.year,
        month: input.month,
        ppkUserId: input.ppkId,
        ppkName: input.ppkName,
        ppkNip: input.ppkNip,
        nomorSPK: built.nomorSPK,
        nomorBAST: built.nomorBAST,
        rows: input.rows.map((r) => ({
          subSurveyActivityId: r.subSurveyActivityId,
        })),
      });
    } catch (e) {
      const bucket =
        process.env.SUPABASE_MONTHLY_STAFF_DOC_BUCKET || 'monthly-staff-docs';
      await this.storage.removeMany(bucket, [
        spk?.objectPath,
        bast?.objectPath,
      ]);
      throw e;
    }

    return {
      spkExcel: built.spkExcel && {
        filename: built.spkExcel.filename,
        base64: built.spkExcel.buffer.toString('base64'),
      },
      bastExcel: built.bastExcel && {
        filename: built.bastExcel.filename,
        base64: built.bastExcel.buffer.toString('base64'),
      },
      spkUrl: spk?.signedUrl ?? '',
      bastUrl: bast?.signedUrl ?? '',
      nomorSPK: built.nomorSPK,
      nomorBAST: built.nomorBAST,
      expiresAt: (spk ?? bast)!.expiresAt,
    };
  }

  async generateMonthlyStaffDocsBuffers(input: {
    userId: string;
    month: number;
    year: number;
    ppkId: string;
    ppkName: string;
    ppkNip: string;
    nomorSPK?: string;
    nomorBAST?: string;
    spkDocDate: Date;
    bastDocDate: Date;
    pekerjaanPetugas?: string;
    desaTinggalPetugas?: string;
    rows: Array<{
      subSurveyActivityId: string;
      totalDocs: number;
      unitName?: string;
      included?: boolean;
      includedSPK?: boolean;
      includedBAST?: boolean;
    }>;
  }) {
    const user = await this.prisma.user.findUnique({
      where: { id: input.userId },
    });
    if (!user) throw new NotFoundException('User tidak ditemukan');

    const petugasName = user?.name || 'Petugas';
    const pekerjaanPetugas = String(
      input.pekerjaanPetugas ?? (user as any)?.job_name ?? '',
    ).trim();

    const desaTinggalPetugas = String(
      input.desaTinggalPetugas ?? (user as any)?.village?.name ?? '',
    ).trim();

    const preview = await this.getMonthlyStaffDocPreview(
      input.userId,
      input.month,
      input.year,
    );
    const previewMap = new Map(
      preview.map((r: any) => [r.subSurveyActivityId, r]),
    );

    const preparedRows = (input.rows || [])
      .map((r) => {
        const base = previewMap.get(r.subSurveyActivityId);
        if (!base) return null;
        const includeSPK =
          ((r as any).includedSPK ?? (r as any).included ?? false) === true &&
          Boolean(base.spkEligible);
        const includeBAST =
          ((r as any).includedBAST ?? (r as any).included ?? false) === true &&
          Boolean(base.bastEligible);

        if (!includeSPK && !includeBAST) return null;
        const unitName =
          String((r as any).unitName ?? 'Dokumen').trim() || 'Dokumen';
        const totalDocs = Number(r.totalDocs ?? base.totalDocs);
        if (!Number.isFinite(totalDocs) || totalDocs <= 0) {
          throw new BadRequestException(
            `Jumlah satuan tidak valid untuk kegiatan "${base.activityName ?? '-'}".`,
          );
        }
        const unitCost = Number(base.unitCost ?? 0);
        if (!Number.isFinite(unitCost) || unitCost <= 0) {
          throw new BadRequestException(
            `Honor satuan belum diatur atau bernilai 0 untuk kegiatan "${base.activityName ?? '-'}".`,
          );
        }
        const totalCost = Number(unitCost * totalDocs);
        return {
          subSurveyActivityId: base.subSurveyActivityId,
          activityName: base.activityName,
          startDate: new Date(base.startDate),
          endDate: new Date(base.endDate),
          totalDocs,
          unitCost,
          totalCost,
          budgetCode: (base.budgetCode ?? '') as string,
          unitName,
          spkMonth: Number(base.spkMonth ?? input.month),
          spkYear: Number(base.spkYear ?? input.year),
          bastMonth: Number(base.bastMonth ?? input.month),
          bastYear: Number(base.bastYear ?? input.year),
          includeSPK,
          includeBAST,
        };
      })
      .filter(Boolean) as any[];

    const spkEligibleRows = preparedRows.filter((r) => r.includeSPK);
    const bastEligibleRows = preparedRows.filter((r) => r.includeBAST);
    const eligibleRows = [...spkEligibleRows, ...bastEligibleRows];

    if (spkEligibleRows.length === 0 && bastEligibleRows.length === 0) {
      throw new BadRequestException(
        'Tidak ada kegiatan yang bisa dicetak pada periode ini.',
      );
    }

    const minStart = new Date(
      Math.min(...eligibleRows.map((r) => r.startDate.getTime())),
    );
    const maxEnd = new Date(
      Math.max(...eligibleRows.map((r) => r.endDate.getTime())),
    );

    const numbers = await this.documentNumbers(input.year, {
      userId: input.userId,
      SPK: spkEligibleRows.length ? input.month : 0,
      BAST: bastEligibleRows.length ? input.month : 0,
    });
    const assigned = numbers(input.userId, input.month);
    const nomorSPK = spkEligibleRows.length ? assigned.nomorSPK : '';
    const nomorBAST = bastEligibleRows.length ? assigned.nomorBAST : '';
    if (
      (spkEligibleRows.length && !nomorSPK) ||
      (bastEligibleRows.length && !nomorBAST)
    ) {
      throw new BadRequestException(
        'Nomor dokumen tidak tersedia. Muat ulang data mitra.',
      );
    }
    const spkReferences = new Set<string>();
    const years = new Map([[input.year, numbers]]);
    for (const row of bastEligibleRows) {
      if (!years.has(row.spkYear))
        years.set(row.spkYear, await this.documentNumbers(row.spkYear));
      const ref = years.get(row.spkYear)!(input.userId, row.spkMonth).nomorSPK;
      if (ref) spkReferences.add(ref);
    }

    const hariSpk = this.dayNameId(input.spkDocDate);
    const hariBast = this.dayNameId(input.bastDocDate);
    const namaBulanSpk = this.monthNameId(input.spkDocDate.getMonth() + 1);
    const namaBulanBast = this.monthNameId(input.bastDocDate.getMonth() + 1);
    const bulanPeriode = this.monthNameId(input.month);
    const bulanPeriodeCaps = String(bulanPeriode || '').toUpperCase();
    const tanggalFormatSpk = this.formatDateLongId(input.spkDocDate);
    const tanggalSpk = input.spkDocDate.getDate();
    const tanggalTerbilangSpk = this.terbilang(tanggalSpk);

    const tanggalFormatBast = this.formatDateLongId(input.bastDocDate);
    const tanggalBast = input.bastDocDate.getDate();
    const tanggalTerbilangBast = this.terbilang(tanggalBast);

    const tanggalMulai = minStart.getDate();
    const tanggalSelesai = maxEnd.getDate();
    const tanggalMulaiPerjanjian = this.formatDateLongId(minStart);
    const tanggalSelesaiPerjanjian = this.formatDateLongId(maxEnd);
    const jangkaWaktuPerjanjian = this.formatDateRangeId(minStart, maxEnd);

    const grandTotal = spkEligibleRows.reduce(
      (acc, r) => acc + (Number(r.totalCost) || 0),
      0,
    );

    if (
      spkEligibleRows.length > 0 &&
      (!Number.isFinite(grandTotal) || grandTotal <= 0)
    ) {
      throw new BadRequestException(
        'Total honor SPK tidak valid. Pastikan jumlah satuan dan honor satuan sudah benar.',
      );
    }

    const honorTotalAll = this.formatNumberID(grandTotal);
    const honorTotalAllTerbilang = this.terbilang(Math.floor(grandTotal));
    const honorTerbilang = `${honorTotalAllTerbilang} Rupiah`.trim();

    const rowsSpk = spkEligibleRows.map((r, i) => {
      const tglMulai = this.formatDateLongId(r.startDate);
      const tglSelesai = this.formatDateLongId(r.endDate);
      const tanggalMulaiRow = String(r.startDate.getDate());
      const tanggalSelesaiRow = String(r.endDate.getDate());
      const jangkaWaktu = this.formatDateRangeId(r.startDate, r.endDate);
      const honorSatuan = this.formatNumberID(r.unitCost);
      const honorTotal = this.formatNumberID(r.totalCost);
      return {
        no: i + 1,
        kegiatan: r.activityName,
        Kegiatan: r.activityName,
        tanggalMulai: tanggalMulaiRow,
        tanggalSelesai: tanggalSelesaiRow,
        tglMulai,
        tglSelesai,
        jangkaWaktu,
        volume: r.totalDocs,
        satuan: r.unitName,
        honorSatuan,
        honorTotal,
        bebanAnggaran: r.budgetCode || '',
      };
    });

    const rowsBast = bastEligibleRows.map((r, i) => ({
      no: i + 1,
      kegiatan: r.activityName,
      tglSelesai: this.formatDateLongId(r.endDate),
      volume: r.totalDocs,
      satuan: r.unitName,
      bebanAnggaran: r.budgetCode || '',
    }));

    const commonBase = {
      namaPPK: input.ppkName,
      nipPPK: input.ppkNip,
      namaPetugas: petugasName,
      pekerjaanPetugas,
      desaTinggalPetugas,
      tahun: String(input.year),
      bulanPeriode,
      bulanPeriodeCaps,
      tanggalMulai,
      tanggalSelesai,
      tanggalMulaiPerjanjian,
      tanggalSelesaiPerjanjian,
      jangkaWaktuPerjanjian,
    };

    const commonSpk = {
      ...commonBase,
      hariDokumen: hariSpk,
      tahunTerbilang: this.terbilang(input.spkDocDate.getFullYear()),
      tanggal: tanggalSpk,
      tanggalTerbilang: tanggalTerbilangSpk,
      bulan: namaBulanSpk,
      bulanCaps: String(namaBulanSpk || '').toUpperCase(),
      tanggalDokumen: tanggalFormatSpk,
    };

    const commonBast = {
      ...commonBase,
      hariDokumen: hariBast,
      tahunTerbilang: this.terbilang(input.bastDocDate.getFullYear()),
      tanggal: tanggalBast,
      tanggalTerbilang: tanggalTerbilangBast,
      bulan: namaBulanBast,
      bulanCaps: String(namaBulanBast || '').toUpperCase(),
      tanggalDokumen: tanggalFormatBast,
    };

    const spkTemplateRel = path.join('bast-spk', 'template-spk.docx');
    const bastTemplateRel = path.join('bast-spk', 'template-bast.docx');

    const spkBuffer = nomorSPK
      ? this.renderDocxTemplate(spkTemplateRel, {
          ...commonSpk,
          nomorLampiran: nomorSPK,
          nomorSPK,
          honorTotalAll,
          honorTotalAllTerbilang,
          honorTerbilang,
          rows: rowsSpk,
        })
      : null;

    const bastBuffer = nomorBAST
      ? this.renderDocxTemplate(bastTemplateRel, {
          ...commonBast,
          nomorSPK: Array.from(spkReferences).join(', '),
          nomorBAST,
          nomorDokBAST: nomorBAST,
          rows: rowsBast,
        })
      : null;

    const safeName = (s: string) => String(s || '').replace(/[^\w.\-]+/g, '_');
    const spkFileName = safeName(
      `SPK-${petugasName}-${String(input.month).padStart(2, '0')}-${input.year}.docx`,
    );
    const bastFileName = safeName(
      `BAST-${petugasName}-${String(input.month).padStart(2, '0')}-${input.year}.docx`,
    );

    // Render from the same filtered rows and assigned numbers as Word.
    const template = (kind: string) =>
      fs.readFileSync(
        this.resolveTemplatePath(
          path.join('bast-spk', 'lampiran-' + kind + '.xlsx'),
        ),
      );
    const filename = (word: string) =>
      'Lampiran-' + word.replace(/\.docx$/, '.xlsx');
    const spkExcel = nomorSPK
      ? {
          filename: filename(spkFileName),
          buffer: renderMonthlyAttachment(template('spk'), {
            kind: 'SPK',
            name: petugasName,
            year: input.year,
            date: tanggalFormatSpk,
            number: nomorSPK,
            total: grandTotal,
            words: honorTerbilang,
            rows: rowsSpk.map((row, i) => ({
              ...row,
              unitCost: spkEligibleRows[i].unitCost,
              totalCost: spkEligibleRows[i].totalCost,
            })),
          }),
        }
      : null;
    const bastExcel = nomorBAST
      ? {
          filename: filename(bastFileName),
          buffer: renderMonthlyAttachment(template('bast'), {
            kind: 'BAST',
            name: petugasName,
            year: input.year,
            date: tanggalFormatBast,
            number: nomorBAST,
            rows: rowsBast,
          }),
        }
      : null;

    return {
      spkExcel,
      bastExcel,
      spkBuffer,
      bastBuffer,
      spkFileName,
      bastFileName,
      nomorSPK,
      nomorBAST,
    };
  }

  async generateMonthlyStaffDoc(input: {
    userId: string;
    month: number;
    year: number;
    docType: string;
    ppkId: string;
    ppkName: string;
    ppkNip?: string;
    nomorSPK?: string;
    nomorBAST?: string;
    spkDocDate: Date;
    bastDocDate: Date;
    pekerjaanPetugas?: string;
    desaTinggalPetugas?: string;
    rows: Array<{
      subSurveyActivityId: string;
      totalDocs: number;
      unitName?: string;
      included?: boolean;
      includedSPK?: boolean;
      includedBAST?: boolean;
    }>;
  }) {
    const docType = String(input.docType || '').toUpperCase();

    const out = await this.generateMonthlyStaffDocs({
      userId: input.userId,
      month: input.month,
      year: input.year,
      ppkId: input.ppkId,
      ppkName: input.ppkName,
      ppkNip: input.ppkNip || '-',
      nomorSPK: input.nomorSPK,
      nomorBAST: input.nomorBAST,
      spkDocDate: input.spkDocDate,
      bastDocDate: input.bastDocDate,
      pekerjaanPetugas: input.pekerjaanPetugas,
      desaTinggalPetugas: input.desaTinggalPetugas,
      rows: input.rows.map((row) => ({
        ...row,
        includedSPK:
          docType === 'SPK' && (row.includedSPK ?? row.included ?? false),
        includedBAST:
          docType === 'BAST' && (row.includedBAST ?? row.included ?? false),
      })),
    });
    return docType === 'BAST' ? out.bastUrl : out.spkUrl;
  }

  private async resolvePpkSnapshot(input: PpkSnapshotInput) {
    let ppkName = input.ppkName ?? '-';
    let ppkNip = input.ppkNip ?? '-';

    if (input.ppkUserId) {
      const ppk = await this.prisma.user.findUnique({
        where: { id: input.ppkUserId },
        select: { name: true, nip: true },
      });
      if (ppk) {
        ppkName = ppk.name ?? ppkName;
        ppkNip = (ppk as any).nip ?? ppkNip;
      }
    }

    return { ppkName, ppkNip };
  }

  private async upsertMonthlyAdminDocRecap(input: {
    userId: string;
    year: number;
    month: number;
    ppkUserId?: string | null;
    ppkName: string;
    ppkNip: string;
    nomorSPK: string;
    nomorBAST: string;
    rows: Array<{
      subSurveyActivityId: string;
      budgetCode?: string;
    }>;
  }) {
    const { ppkName, ppkNip } = await this.resolvePpkSnapshot({
      ppkUserId: input.ppkUserId ?? null,
      ppkName: input.ppkName ?? null,
      ppkNip: input.ppkNip ?? null,
    });
    const recap = await this.prisma.monthlyAdminDocRecap.upsert({
      where: {
        userId_year_month: {
          userId: input.userId,
          year: input.year,
          month: input.month,
        },
      },
      create: {
        userId: input.userId,
        year: input.year,
        month: input.month,
        ppkUserId: input.ppkUserId ?? null,
        ppkName,
        ppkNip,
        spkNumber: input.nomorSPK ?? null,
        bastNumber: input.nomorBAST ?? null,
      },
      update: {
        ppkUserId: input.ppkUserId ?? null,
        ppkName,
        ppkNip,
        spkNumber: input.nomorSPK || undefined,
        bastNumber: input.nomorBAST || undefined,
      },
    });

    for (const r of input.rows) {
      await this.prisma.monthlyAdminDocRecapItem.upsert({
        where: {
          recapId_subSurveyActivityId: {
            recapId: recap.id,
            subSurveyActivityId: r.subSurveyActivityId,
          },
        },
        create: {
          recapId: recap.id,
          subSurveyActivityId: r.subSurveyActivityId,
        },
        update: {},
      });
    }

    return recap;
  }

  async getMonthlyAdminDocRecapByUserMonth(
    userId: string,
    year: number,
    month: number,
  ) {
    return this.prisma.monthlyAdminDocRecap.findUnique({
      where: { userId_year_month: { userId, year, month } },
      include: {
        ppkUser: { select: { id: true, name: true, nip: true } },
      },
    });
  }

  async updateSubSurveyActivityStatus(
    subSurveyActivityId: string,
    status: any,
  ) {
    return this.prisma.$transaction(async tx=>{
      const config=await lockPhotos(tx,subSurveyActivityId);
      if((config?.archive || config?.archiveDeletedAt) && status!=='SELESAI') throw new BadRequestException('Kegiatan dengan arsip tidak dapat dibuka kembali.');
      const old=await tx.subSurveyActivity.findUniqueOrThrow({where:{id:subSurveyActivityId}});
      const updated=await tx.subSurveyActivity.update({where:{id:subSurveyActivityId},data:{status}});
      await queuePhotos(tx,subSurveyActivityId,status,old.status);
      return updated;
    });
  }
}
