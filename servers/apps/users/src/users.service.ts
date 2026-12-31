import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtVerifyOptions } from '@nestjs/jwt';
import {
  ActivationDto,
  // createUserDto,
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  UpdateBillLimitDto,
  UpdateRoleDto,
  UpdateUserDto,
} from './dto/users.dto';
import { PrismaService } from '../../../prisma/prisma.service';
import { Response } from 'express';
import * as bcrypt from 'bcryptjs';
import { EmailService } from './email/email.service';
import { TokenSender } from './utils/sendToken';
import { Prisma, Role, User } from '@prisma/client';
import * as crypto from 'crypto';
import * as XLSX from 'xlsx';
import dayjs = require('dayjs');
import { BulkSpjDefaultsInput, BulkSpjResult } from './dto/bulk-spj.dto';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';

interface UserData {
  name: string;
  email: string;
  password: string;
  phone_number: string;
  address: string;
  job_name: string;
  nip?: string;
  districtId: string;
  villageId: string;
}

async function saveEvidenceFile(
  buf: Buffer,
  filename: string,
  mimeType?: string,
): Promise<{
  path: string;
  originalName: string;
  mimeType?: string;
  size: number;
  publicUrl?: string;
}> {
  const fs = await import('fs/promises');
  const path = await import('path');
  const uploadDir =
    process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');
  await fs.mkdir(uploadDir, { recursive: true });
  const safeName = `${Date.now()}-${filename.replace(/\s+/g, '_')}`;
  const full = path.join(uploadDir, safeName);
  await fs.writeFile(full, buf);
  const publicBase = process.env.PUBLIC_UPLOAD_BASE_URL;
  return {
    path: full,
    originalName: filename,
    mimeType,
    size: buf.length,
    publicUrl: publicBase ? `${publicBase}/${safeName}` : undefined,
  };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly emailService: EmailService,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {}

  private readonly LOGIN_FAIL_WINDOW_SEC = 10 * 60;
  private readonly LOGIN_LOCK_SEC = 10 * 60;
  private readonly LOGIN_MAX_FAIL = 5;

  private normEmail(email: string) {
    return String(email ?? '')
      .trim()
      .toLowerCase();
  }

  private genBatchCode(prefix = 'HON') {
    const rand = Math.floor(1000 + Math.random() * 9000);
    return `${prefix}-${dayjs().format('YYYYMMDD-HHmm')}-${rand}`;
  }

  private makeDailySignupCode(len = 10) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let out = '';
    for (let i = 0; i < len; i++) {
      out += chars[crypto.randomInt(0, chars.length)];
    }
    return out;
  }

  private todayKey() {
    return dayjs().format('YYYY-MM-DD');
  }

  async getOrCreateDailySignupCode() {
    await this.cleanupSignupCodesKeepOnlyToday();

    const dateKey = this.todayKey();
    let row = await this.prisma.dailySignupCode.findUnique({
      where: { dateKey },
    });

    if (!row) {
      row = await this.prisma.dailySignupCode.create({
        data: { dateKey, code: this.makeDailySignupCode(10) },
      });
    }
    return row;
  }

  async rotateDailySignupCode() {
    await this.cleanupSignupCodesKeepOnlyToday();

    const dateKey = this.todayKey();
    const code = this.makeDailySignupCode(10);

    return this.prisma.dailySignupCode.upsert({
      where: { dateKey },
      create: { dateKey, code },
      update: { code },
    });
  }

  private async cleanupSignupCodesKeepOnlyToday() {
    const today = this.todayKey();
    await this.prisma.dailySignupCode.deleteMany({
      where: { dateKey: { not: today } },
    });
  }

  private parseTanggalLokal(input?: string): Date | null {
    if (!input) return null;
    const parsed = dayjs(input, 'D MMMM YYYY', 'id', true);
    return parsed.isValid() ? parsed.toDate() : null;
  }

  // async createUser(createUserDto: createUserDto) {
  //   const { name, email, phone_number, password, address } = createUserDto;
  //   const hashedPassword = await bcrypt.hash(password, 10);
  //   const user = {
  //     name,
  //     email,
  //     phone_number,
  //     password: hashedPassword,
  //     address,
  //     limit_bill: '0',
  //   };
  //   return this.prisma.user.create({
  //     data: user,
  //   });
  // }

  async register(registerDto: RegisterDto, response: Response) {
    const {
      name,
      email,
      phone_number,
      password,
      address,
      job_name,
      nip,
      districtId,
      villageId,
      signupCode,
    } = registerDto;
    const daily = await this.getOrCreateDailySignupCode();
    const inputCode = String(signupCode ?? '')
      .trim()
      .toUpperCase();
    if (inputCode !== daily.code) {
      throw new BadRequestException('Kode pendaftaran tidak valid!');
    }

    const isEmailExist = await this.prisma.user.findUnique({
      where: {
        email,
      },
    });

    if (isEmailExist) {
      throw new BadRequestException('Email ini sudah dipakai!');
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = {
      name,
      email,
      phone_number,
      password: hashedPassword,
      address,
      job_name,
      nip,
      districtId,
      villageId,
    };
    const activationToken = await this.createActivationToken(user);
    const activationCode = activationToken.activationCode;
    const activation_token = activationToken.token;

    await this.emailService.sendMail({
      email,
      subject: 'Aktivasi akun mu',
      template: './activation-mail',
      name,
      activationCode,
    });
    return { activation_token, response };
  }

  async createActivationToken(user: UserData) {
    const activationCode = Math.floor(1000 + Math.random() * 9000).toString();
    const token = this.jwtService.sign(
      { user, activationCode },
      {
        secret: this.configService.get<string>('ACTIVATION_SECRET'),
        expiresIn: '5m',
      },
    );
    return { token, activationCode };
  }

  async activateUser(activationDto: ActivationDto, response: Response) {
    const { activationToken, activationCode } = activationDto;

    const newUser: { user: UserData; activationCode: string } =
      this.jwtService.verify(activationToken, {
        secret: this.configService.get<string>('ACTIVATION_SECRET'),
      } as JwtVerifyOptions) as { user: UserData; activationCode: string };

    if (newUser.activationCode !== activationCode) {
      throw new BadRequestException('Kode Aktivasi tidak sesuai!');
    }

    const {
      name,
      email,
      password,
      phone_number,
      address,
      job_name,
      nip,
      districtId,
      villageId,
    } = newUser.user;
    const existUser = await this.prisma.user.findUnique({
      where: {
        email,
      },
    });

    if (existUser) {
      throw new BadRequestException('Akun ini sudah tersedia!');
    }

    const user = await this.prisma.user.create({
      data: {
        name,
        email,
        password,
        phone_number,
        address,
        job_name,
        nip,
        districtId,
        villageId,
        limit_bill: '0',
      },
    });

    return { user, response };
  }

  async Login(LoginDto: LoginDto, response?: Response, req?: any) {
    const { email, password } = LoginDto;
    const e = this.normEmail(email);

    const ip =
      req?.ip ||
      req?.headers?.['x-forwarded-for']?.toString()?.split(',')?.[0]?.trim() ||
      req?.socket?.remoteAddress ||
      'unknown';

    const lockKey = `login:lock:${e}`;
    const lockedUntil = await this.cache.get<string>(lockKey);
    if (lockedUntil) {
      throw new BadRequestException(
        `Akun sementara dikunci karena terlalu banyak percobaan login. Coba lagi setelah ${lockedUntil}.`,
      );
    }

    const user = await this.prisma.user.findUnique({ where: { email: e } });
    const isValid =
      user && (await this.comparePassword(password, user.password));

    if (!isValid) {
      const failKey = `login:fail:${e}`;
      const failIpKey = `login:failip:${ip}:${e}`;

      const curFail = (await this.cache.get<number>(failKey)) ?? 0;
      const curFailIp = (await this.cache.get<number>(failIpKey)) ?? 0;
      const nextFail = curFail + 1;
      const nextFailIp = curFailIp + 1;

      await this.cache.set(failKey, nextFail, this.LOGIN_FAIL_WINDOW_SEC);
      await this.cache.set(failIpKey, nextFailIp, this.LOGIN_FAIL_WINDOW_SEC);

      if (
        nextFail >= this.LOGIN_MAX_FAIL ||
        nextFailIp >= this.LOGIN_MAX_FAIL
      ) {
        const until = dayjs()
          .add(this.LOGIN_LOCK_SEC, 'second')
          .format('HH:mm:ss');
        await this.cache.set(lockKey, until, this.LOGIN_LOCK_SEC);
        await this.cache.del(failKey);
        await this.cache.del(failIpKey);
        throw new BadRequestException(
          `Terlalu banyak percobaan login gagal. Akun dikunci sampai ${until}.`,
        );
      }

      throw new BadRequestException('Email atau password salah');
    }

    if (user && (await this.comparePassword(password, user.password))) {
      await this.cache.del(`login:fail:${e}`);
      await this.cache.del(`login:failip:${ip}:${e}`);
      await this.cache.del(`login:lock:${e}`);
      const tokenSender = new TokenSender(this.configService, this.jwtService);
      return tokenSender.sendToken(user);
    } else {
      return {
        user: null,
        accessToken: null,
        refreshToken: null,
        error: {
          message: 'Email atau Password tidak sesuai!',
        },
      };
    }
  }

  async comparePassword(
    password: string,
    hashedPassword: string,
  ): Promise<boolean> {
    return await bcrypt.compare(password, hashedPassword);
  }

  async generateForgotPasswordLink(user: User) {
    const forgotPasswordToken = this.jwtService.sign(
      {
        user,
      },
      {
        secret: this.configService.get<string>('FORGOT_PASSWORD_SECRET'),
        expiresIn: '5m',
      },
    );
    return forgotPasswordToken;
  }

  async forgotPassword(forgotPasswordDto: ForgotPasswordDto) {
    const { email } = forgotPasswordDto;
    const user = await this.prisma.user.findUnique({
      where: {
        email,
      },
    });

    if (!user) {
      throw new BadRequestException(
        'Pengguna dengan email ini tidak ditemukan!',
      );
    }
    const forgotPasswordToken = await this.generateForgotPasswordLink(user);

    const resetPasswordUrl =
      this.configService.get<string>('CLIENT_SIDE_URI') +
      `/reset-password?verify=${forgotPasswordToken}`;

    await this.emailService.sendMail({
      email,
      subject: 'Reset Passwordmu!',
      template: './forgot-password',
      name: user.name,
      activationCode: resetPasswordUrl,
    });

    return { message: `Permintaan reset password berhasil dikirim!` };
  }

  async resetPassword(resetPasswordDto: ResetPasswordDto) {
    const { password, activationToken } = resetPasswordDto;

    const decoded = await this.jwtService.decode(activationToken);

    if (!decoded || decoded?.exp * 1000 < Date.now()) {
      throw new BadRequestException('Invalid token!');
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await this.prisma.user.update({
      where: {
        id: decoded.user.id,
      },
      data: {
        password: hashedPassword,
      },
    });

    return { user };
  }

  async getLoggedInUser(req: any) {
    const accessToken = req.accesstoken;
    const refreshToken = req.refreshtoken;
    const user = await this.prisma.user.findUnique({
      where: { id: req.user.id },
      include: {
        district: { select: { id: true, name: true } },
        village: { select: { id: true, name: true } },
      },
    });
    return { user, accessToken, refreshToken };
  }

  async Logout(req: any) {
    req.user = null;
    req.accesstoken = null;
    req.refreshtoken = null;
    return { message: 'Logout berhasil!' };
  }

  async getUsers() {
    return this.prisma.user.findMany({
      include: {
        village: { select: { id: true, name: true } },
        district: { select: { id: true, name: true } },
      },
      orderBy: { name: 'asc' },
    });
  }

  async getUsersPage(input: {
    page: number;
    pageSize: number;
    search?: string | null;
    primaryRole?: Role | null;
  }) {
    const page = Math.max(1, Number(input?.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(input?.pageSize ?? 25)));
    const skip = (page - 1) * pageSize;
    const keyword = String(input?.search ?? '').trim();

    const normalizeRoleKeyword = (value: string) => {
      const cleaned = value.trim().toLowerCase();
      const aliases: Record<string, 'User' | 'Admin' | 'Superadmin' | 'Supervisor' | 'Keuangan'> = {
        user: 'User',
        petugas: 'User',
        admin: 'Admin',
        superadmin: 'Superadmin',
        'super admin': 'Superadmin',
        supervisor: 'Supervisor',
        pengawas: 'Supervisor',
        keuangan: 'Keuangan',
      };
      return aliases[cleaned] ?? null;
    };

    const category = new Map<string, 'User' | 'Supervisor' | 'Admin'>([
      ['pegawai mitra', 'User'], ['mitra', 'User'],
      ['pegawai organik', 'Supervisor'], ['organik', 'Supervisor'],
      ['ketua tim', 'Admin'],
    ]).get(keyword.toLowerCase().replace(/\s+/g, ' '));
    const roleKeyword = keyword ? normalizeRoleKeyword(keyword) : null;

    const searchOr: Prisma.UserWhereInput[] = keyword
      ? [
          { name: { contains: keyword, mode: 'insensitive' } },
          { email: { contains: keyword, mode: 'insensitive' } },
          { nip: { contains: keyword, mode: 'insensitive' } },
          { phone_number: { contains: keyword, mode: 'insensitive' } },
          { job_name: { contains: keyword, mode: 'insensitive' } },
          { address: { contains: keyword, mode: 'insensitive' } },
          { district: { name: { contains: keyword, mode: 'insensitive' } } },
          { village: { name: { contains: keyword, mode: 'insensitive' } } },
        ]
      : [];

    if (category) searchOr.push({ primaryRole: { equals: category } });
    if (roleKeyword) {
      searchOr.push(
        { primaryRole: { equals: roleKeyword } },
        { roles: { has: roleKeyword } },
      );
    }

    const where: Prisma.UserWhereInput = {
      ...(keyword ? { OR: searchOr } : {}),
      ...(input.primaryRole ? { primaryRole: input.primaryRole } : {}),
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        include: {
          village: { select: { id: true, name: true } },
          district: { select: { id: true, name: true } },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip,
        take: pageSize,
      }),
    ]);

    return {
      items,
      total,
      page,
    };
  }

  async updateUserProfile(
    userId: string,
    updateData: UpdateUserDto,
  ): Promise<User> {
    const cleanedData = Object.fromEntries(
      Object.entries(updateData).filter(([_, value]) => value !== null),
    );
    return this.prisma.user.update({
      where: { id: userId },
      data: cleanedData,
    });
  }

  async editUserRoles(userId: string, dto: UpdateRoleDto) {
    const data: any = {};

    if (dto.primaryRole) {
      data.primaryRole = dto.primaryRole;
    }

    if (dto.name !== undefined) data.name = dto.name;

    if (dto.roles) {
      data.roles = dto.roles;

      if (dto.primaryRole && !dto.roles.includes(dto.primaryRole)) {
        throw new Error('primaryRole harus termasuk di roles');
      }
    }
    return this.prisma.user.update({
      where: { id: userId },
      data,
    });
  }

  async findMany(args: Prisma.UserFindManyArgs) {
    return this.prisma.user.findMany(args);
  }

  async findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: { id },
    });
  }

  async editUserBillLimit(
    userId: string,
    updateBillLimit: UpdateBillLimitDto,
  ): Promise<User> {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        name: updateBillLimit.name,
        limit_bill: updateBillLimit.limit_bill,
      },
    });
  }

  async bulkSubmitSpjHonorFromFile(
    fileBuffer: Buffer,
    fileName: string,
    fileMime?: string,
    defaults?: BulkSpjDefaultsInput,
  ): Promise<BulkSpjResult> {
    const workbook = XLSX.read(fileBuffer, { type: 'buffer' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows: any[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

    if (!defaults?.subSurveyActivityId) {
      throw new Error('defaults.subSurveyActivityId wajib diisi.');
    }

    const evidence = await saveEvidenceFile(fileBuffer, fileName, fileMime);

    const batchCode = this.genBatchCode();
    const subSurveyActivityId = defaults.subSurveyActivityId;
    const submitState = defaults?.submitState || 'Menunggu';
    const defaultSubmitDate =
      this.parseTanggalLokal(defaults?.submitDate) || new Date();

    let inserted = 0;
    let skippedDuplicates = 0;
    const errors: { rowIndex: number; message: string }[] = [];

    await this.prisma.$transaction(async (tx) => {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        try {
          const userId = String(r.userId || '').trim();
          let targetUserId = userId;
          if (!targetUserId) throw new Error('petugas tidak ditemukan.');

          const _tanggal = String(r.tanggal || '').trim();
          const submitDate =
            this.parseTanggalLokal(_tanggal) || defaultSubmitDate;

          const honorNominal = r.honorNominal
            ? Number(r.honorNominal)
            : undefined;
          const noteObj = {
            batch: batchCode,
            noSurat: defaults?.noSurat || null,
            keterangan: defaults?.keterangan || null,
            honorNominal: Number.isFinite(honorNominal) ? honorNominal : null,
            uraian: r.uraian || null,
            catatanBaris: r.catatanBaris || null,
          };
          const noteJson = JSON.stringify(noteObj);

          const checksumBase = `${targetUserId}|${subSurveyActivityId}|${dayjs(submitDate).format('YYYY-MM-DD')}|${honorNominal ?? ''}|${defaults?.noSurat ?? ''}`;
          const checksum = crypto
            .createHash('sha256')
            .update(checksumBase)
            .digest('hex');

          const existed = await tx.submitSPJ.findFirst({
            where: { verifyNote: { contains: checksum } },
            select: { id: true },
          });
          if (existed) {
            skippedDuplicates++;
            continue;
          }

          await tx.submitSPJ.create({
            data: {
              userId: targetUserId,
              subSurveyActivityId,
              verifyNote: `${noteJson} | checksum=${checksum}`,
              submitState,
              submitDate,
              approveDate: null,

              eviDocumentPath: evidence.path,
              eviOriginalName: evidence.originalName,
              eviMimeType: evidence.mimeType || null,
              eviSize: evidence.size,
              eviDocumentSignedUrl: evidence.publicUrl || null,
            } as any,
          });

          inserted++;
        } catch (e: any) {
          errors.push({ rowIndex: i + 2, message: e?.message || 'Row error' });
        }
      }
    });

    return {
      batchCode,
      inserted,
      skippedDuplicates,
      errors,
      evidenceUrl: evidence.publicUrl,
    };
  }

  async getUnreadNotificationCount(recipientId: string): Promise<number> {
    return this.prisma.notification.count({
      where: { recipientId, channel: 'IN_APP', isRead: false },
    });
  }

  async getMyNotifications(params: {
    recipientId: string;
    take?: number;
    cursor?: string;
  }) {
    const take = Math.min(Math.max(params.take ?? 10, 1), 30);

    const items = await this.prisma.notification.findMany({
      where: { recipientId: params.recipientId, channel: 'IN_APP' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
      include: { actor: { select: { name: true } } },
    });

    let nextCursor: string | undefined;
    let sliced = items;
    if (items.length > take) {
      nextCursor = items[take - 1]?.id;
      sliced = items.slice(0, take);
    }

    return {
      items: sliced.map((n) => ({
        id: n.id,
        type: n.type,
        targetType: n.targetType,
        targetId: n.targetId,
        title: n.title,
        body: n.body ?? null,
        actorName: n.actor?.name ?? null,
        channel: n.channel,
        isRead: n.isRead,
        readAt: n.readAt ?? null,
        createdAt: n.createdAt,
        metadata: n.metadata ? JSON.stringify(n.metadata) : null,
      })),
      nextCursor,
    };
  }

  async markNotificationRead(params: {
    recipientId: string;
    notificationId: string;
  }) {
    const updated = await this.prisma.notification.updateMany({
      where: {
        id: params.notificationId,
        recipientId: params.recipientId,
        channel: 'IN_APP',
      },
      data: { isRead: true, readAt: new Date() },
    });
    return updated.count > 0;
  }

  async markAllNotificationsRead(recipientId: string): Promise<number> {
    const updated = await this.prisma.notification.updateMany({
      where: { recipientId, channel: 'IN_APP', isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return updated.count;
  }

  private readonly DEFAULT_PPK_SETTING_KEY = 'DEFAULT_PPK_USER_ID';
  private readonly MONTHLY_DOC_SPK_START_KEY = 'MONTHLY_DOC_SPK_START_NUMBER';
  private readonly MONTHLY_DOC_BAST_START_KEY = 'MONTHLY_DOC_BAST_START_NUMBER';
  private readonly MONTHLY_DOC_SPK_CURRENT_KEY =
    'MONTHLY_DOC_SPK_CURRENT_NUMBER';
  private readonly MONTHLY_DOC_BAST_CURRENT_KEY =
    'MONTHLY_DOC_BAST_CURRENT_NUMBER';
  private readonly MONTHLY_DOC_SPK_FORMAT_KEY = 'MONTHLY_DOC_SPK_FORMAT';
  private readonly MONTHLY_DOC_BAST_FORMAT_KEY = 'MONTHLY_DOC_BAST_FORMAT';
  private readonly DEFAULT_SPK_FORMAT = '{KODE}/16030/HK.600/{MM}/SPK/{YYYY}';
  private readonly DEFAULT_BAST_FORMAT = '{KODE}/16030/HK.600/{MM}/BAST/{YYYY}';

  private isEligibleDefaultPpkRole(role: any): boolean {
    // eligible roles for being selected as default PPK
    return ['Keuangan', 'Admin', 'Supervisor', 'Superadmin'].includes(
      String(role),
    );
  }

  async setDefaultPpkUser(currentUser: User, userId: string) {
    if (String((currentUser as any)?.primaryRole) !== 'Superadmin') {
      throw new BadRequestException(
        'Hanya Superadmin yang dapat mengubah default PPK.',
      );
    }

    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, primaryRole: true },
    });

    if (!target) throw new BadRequestException('User PPK tidak ditemukan.');

    if (!this.isEligibleDefaultPpkRole((target as any).primaryRole)) {
      throw new BadRequestException(
        'Role user tersebut tidak memenuhi syarat sebagai default PPK.',
      );
    }

    await this.prisma.systemSetting.upsert({
      where: { key: this.DEFAULT_PPK_SETTING_KEY },
      create: { key: this.DEFAULT_PPK_SETTING_KEY, value: target.id },
      update: { value: target.id },
    });

    return true;
  }

  private parsePositiveInt(value: any, fallback: number) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    const out = Math.floor(n);
    return out >= 1 ? out : fallback;
  }

  private async getSettingNumber(key: string, fallback: number) {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key },
      select: { value: true },
    });
    return this.parsePositiveInt(row?.value, fallback);
  }

  private async getSettingString(key: string, fallback: string) {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key },
      select: { value: true },
    });
    const value = String(row?.value ?? '').trim();
    return value || fallback;
  }

  private normalizeDocFormat(format: string, fallback: string) {
    const value = String(format ?? '').trim();
    if (!value) return fallback;
    if (!value.includes('{KODE}') && !value.includes('{NO}')) {
      throw new BadRequestException(
        'Format nomor wajib memuat token {KODE} atau {NO}.',
      );
    }
    return value;
  }

  async getDocNumberConfig() {
    const spkStartNumber = await this.getSettingNumber(
      this.MONTHLY_DOC_SPK_START_KEY,
      1,
    );
    const bastStartNumber = await this.getSettingNumber(
      this.MONTHLY_DOC_BAST_START_KEY,
      1,
    );

    const currentSpkNumber = await this.getSettingNumber(
      this.MONTHLY_DOC_SPK_CURRENT_KEY,
      spkStartNumber - 1,
    );
    const currentBastNumber = await this.getSettingNumber(
      this.MONTHLY_DOC_BAST_CURRENT_KEY,
      bastStartNumber - 1,
    );

    const spkFormat = await this.getSettingString(
      this.MONTHLY_DOC_SPK_FORMAT_KEY,
      this.DEFAULT_SPK_FORMAT,
    );
    const bastFormat = await this.getSettingString(
      this.MONTHLY_DOC_BAST_FORMAT_KEY,
      this.DEFAULT_BAST_FORMAT,
    );

    return {
      spkStartNumber,
      bastStartNumber,
      spkFormat,
      currentSpkNumber,
      currentBastNumber,
      nextSpkNumber: Math.max(currentSpkNumber + 1, spkStartNumber),
      nextBastNumber: Math.max(currentBastNumber + 1, bastStartNumber),
    };
  }

  async setDocNumberConfig(
    currentUser: User,
    spkStartNumber: number,
    bastStartNumber: number,
    spkFormat?: string,
    bastFormat?: string,
  ) {
    if (String((currentUser as any)?.primaryRole) !== 'Superadmin') {
      throw new BadRequestException(
        'Hanya Superadmin yang dapat mengubah nomor awal SPK/BAST.',
      );
    }

    const nextSpkStart = this.parsePositiveInt(spkStartNumber, 1);
    const nextBastStart = this.parsePositiveInt(bastStartNumber, 1);
    const nextSpkFormat = this.normalizeDocFormat(
      spkFormat ?? this.DEFAULT_SPK_FORMAT,
      this.DEFAULT_SPK_FORMAT,
    );
    const nextBastFormat = this.normalizeDocFormat(
      bastFormat ?? this.DEFAULT_BAST_FORMAT,
      this.DEFAULT_BAST_FORMAT,
    );

    await this.prisma.$transaction(async (tx) => {
      const currentSpk = await tx.systemSetting.findUnique({
        where: { key: this.MONTHLY_DOC_SPK_CURRENT_KEY },
        select: { value: true },
      });
      const currentBast = await tx.systemSetting.findUnique({
        where: { key: this.MONTHLY_DOC_BAST_CURRENT_KEY },
        select: { value: true },
      });

      await tx.systemSetting.upsert({
        where: { key: this.MONTHLY_DOC_SPK_START_KEY },
        create: {
          key: this.MONTHLY_DOC_SPK_START_KEY,
          value: String(nextSpkStart),
        },
        update: { value: String(nextSpkStart) },
      });

      await tx.systemSetting.upsert({
        where: { key: this.MONTHLY_DOC_BAST_START_KEY },
        create: {
          key: this.MONTHLY_DOC_BAST_START_KEY,
          value: String(nextBastStart),
        },
        update: { value: String(nextBastStart) },
      });

      await tx.systemSetting.upsert({
        where: { key: this.MONTHLY_DOC_SPK_FORMAT_KEY },
        create: { key: this.MONTHLY_DOC_SPK_FORMAT_KEY, value: nextSpkFormat },
        update: { value: nextSpkFormat },
      });

      await tx.systemSetting.upsert({
        where: { key: this.MONTHLY_DOC_BAST_FORMAT_KEY },
        create: { key: this.MONTHLY_DOC_BAST_FORMAT_KEY, value: nextBastFormat },
        update: { value: nextBastFormat },
      });

      const currentSpkNumber = this.parsePositiveInt(
        currentSpk?.value,
        nextSpkStart - 1,
      );
      const currentBastNumber = this.parsePositiveInt(
        currentBast?.value,
        nextBastStart - 1,
      );

      if (currentSpkNumber < nextSpkStart - 1) {
        await tx.systemSetting.upsert({
          where: { key: this.MONTHLY_DOC_SPK_CURRENT_KEY },
          create: {
            key: this.MONTHLY_DOC_SPK_CURRENT_KEY,
            value: String(nextSpkStart - 1),
          },
          update: { value: String(nextSpkStart - 1) },
        });
      }

      if (currentBastNumber < nextBastStart - 1) {
        await tx.systemSetting.upsert({
          where: { key: this.MONTHLY_DOC_BAST_CURRENT_KEY },
          create: {
            key: this.MONTHLY_DOC_BAST_CURRENT_KEY,
            value: String(nextBastStart - 1),
          },
          update: { value: String(nextBastStart - 1) },
        });
      }
    });

    return true;
  }

  async ppkOptions() {
    const users = await this.prisma.user.findMany({
      where: { primaryRole: { not: 'User' as any } },
      select: {
        id: true,
        name: true,
        nip: true,
        primaryRole: true,
      },
      orderBy: { name: 'asc' },
    });

    const setting = await this.prisma.systemSetting.findUnique({
      where: { key: this.DEFAULT_PPK_SETTING_KEY },
      select: { value: true },
    });

    const defaultId = String(setting?.value ?? '').trim();

    return users.map((u) => ({
      ...u,
      isDefault: defaultId ? u.id === defaultId : false,
    }));
  }
}
