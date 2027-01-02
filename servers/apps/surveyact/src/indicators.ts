import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  Args,
  Context,
  Field,
  Float,
  ID,
  InputType,
  Int,
  Mutation,
  ObjectType,
  Query,
  Resolver,
} from '@nestjs/graphql';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { currentPeriod } from './monthly-document-numbers';

@InputType()
export class IndicatorImportRow {
  @Field({ nullable: true }) unit?: string;
  @Field(() => Float, { nullable: true }) pkTarget?: number;
  @Field(() => Int) row!: number;
  @Field() name!: string;
  @Field({ nullable: true }) code?: string;
  @Field({ nullable: true }) objective?: string;
  @Field({ nullable: true }) outcome?: string;
  @Field(() => Float, { nullable: true }) target?: number;
  @Field(() => ID, { nullable: true }) ikuId?: string;
  @Field(() => ID, { nullable: true }) teamId?: string;
  @Field(() => ID, { nullable: true }) ikiId?: string;
  @Field(() => ID, { nullable: true }) employeeId?: string;
}

function unit(value?: string) {
  const u = value || 'Persen';
  if (!['Persen', 'Poin'].includes(u)) bad('Satuan harus Persen atau Poin.');
  return u;
}
function annualTarget(value?: number) {
  if (value == null) return null;
  if (!Number.isFinite(value) || value < 0)
    bad('Target PK tidak boleh negatif.');
  return value;
}
function contract(r: { target?: number; outcome?: string }) {
  const target = r.target ?? 100;
  if (!Number.isFinite(target) || target < 0 || target > 100)
    bad('Target penyelesaian kegiatan IKI harus 0–100%.');
  return {
    target,
    outcome: r.outcome?.trim() ? clean(r.outcome, 'Sasaran') : null,
  };
}
export async function insertIndicators(
  tx: DB,
  actor: string,
  year: number,
  kind: string,
  rows: IndicatorImportRow[],
) {
  checkYear(year);
  if (!rows.length || rows.length > 500)
    bad('Unggah 1 sampai 500 baris per file.');
  const access = await indicatorAccess(tx, actor);
  const keys = new Set<string>();
  function unique(row: number, ...parts: string[]) {
    const key = JSON.stringify(parts);
    if (keys.has(key)) bad('Data ganda pada baris ' + row + '.');
    keys.add(key);
  }
  if (kind === 'IKU') {
    const data = rows.map((r) => {
      const code = clean(
        r.code ?? '',
        'Kode IKU baris ' + r.row,
        50,
      ).toUpperCase();
      unique(r.row, code);
      const target = r.target;
      if (
        typeof target !== 'number' ||
        !Number.isFinite(target) ||
        target < 0 ||
        target > 100
      )
        throw new BadRequestException(
          'Target kegiatan harus 0–100% pada baris ' + r.row + '.',
        );
      return {
        year,
        code,
        createdBy: actor,
        unit: unit(r.unit),
        pkTarget: annualTarget(r.pkTarget),
        target,
        name: clean(r.name, 'Indikator baris ' + r.row),
        objective: clean(r.objective ?? '', 'Tujuan baris ' + r.row),
        outcome: clean(r.outcome ?? '', 'Sasaran baris ' + r.row),
      };
    });
    const existing = await tx.iku.findMany({
      where: { year },
      select: { code: true },
    });
    const codes = new Set(existing.map((i) => i.code.toUpperCase()));
    const duplicate = data.findIndex((i) => codes.has(i.code));
    if (duplicate >= 0)
      bad('Kode IKU baris ' + rows[duplicate].row + ' sudah terdaftar.');
    return (await tx.iku.createMany({ data })).count;
  }
  if (kind === 'IKI') {
    const parents = await tx.iku.findMany({
      where: { year },
      select: { id: true },
    });
    const valid = new Set(parents.map((p) => p.id));
    const data = rows.map((r) => {
      const teamId = r.teamId ?? '',
        ikuId = r.ikuId ?? '';
      if (!valid.has(ikuId))
        bad('IKU tidak tersedia pada tahun ini di baris ' + r.row + '.');
      access.requireTeam(teamId);
      const name = clean(r.name, 'IKI Ketua Tim baris ' + r.row, 500);
      unique(r.row, ikuId, teamId, name.toUpperCase());
      return { teamId, ikuId, name, ...contract(r) };
    });
    const existing = await tx.iki.findMany({
      where: { iku: { year }, teamId: { in: access.teams.map((t) => t.id) } },
      select: { name: true, teamId: true, ikuId: true },
    });
    for (const i of existing)
      if (keys.has(JSON.stringify([i.ikuId, i.teamId, i.name.toUpperCase()])))
        bad('IKI Ketua Tim sudah terdaftar. Perbarui daftar dan periksa file.');
    return (await tx.iki.createMany({ data })).count;
  }
  if (kind !== 'IKI Pegawai') bad('Jenis template tidak dikenal.');
  const parents = await tx.iki.findMany({
    where: { iku: { year }, teamId: { in: access.teams.map((t) => t.id) } },
    select: {
      id: true,
      ikuId: true,
      employees: { select: { employeeId: true } },
    },
  });
  const byId = new Map(parents.map((p) => [p.id, p]));
  const supervisors = new Set(
    (
      await tx.user.findMany({
        where: { primaryRole: 'Supervisor' },
        select: { id: true },
      })
    ).map((p) => p.id),
  );
  const data = rows.map((r) => {
    const ikiId = r.ikiId ?? '',
      employeeId = r.employeeId ?? '';
    const parent = byId.get(ikiId);
    if (!parent || parent.ikuId !== r.ikuId)
      throw new BadRequestException(
        'IKU dan IKI Ketua Tim tidak cocok atau di luar wewenang pada baris ' +
          r.row +
          '.',
      );
    if (!supervisors.has(employeeId))
      bad(
        'Pilih kategori Pegawai Organik (akses Pengawas) pada baris ' +
          r.row +
          '.',
      );
    if (parent.employees.some((p) => p.employeeId === employeeId))
      bad('IKI Pegawai baris ' + r.row + ' sudah terdaftar.');
    unique(r.row, ikiId, employeeId);
    return {
      ikiId,
      employeeId,
      ...contract(r),
      name: clean(r.name, 'IKI Pegawai baris ' + r.row, 500),
    };
  });
  return (await tx.employeeIki.createMany({ data })).count;
}

@InputType()
export class IkuInput {
  @Field({ nullable: true }) unit?: string;
  @Field(() => Float, { nullable: true }) pkTarget?: number;
  @Field(() => ID, { nullable: true }) id?: string;
  @Field(() => Int) year!: number;
  @Field() code!: string;
  @Field() name!: string;
  @Field() objective!: string;
  @Field() outcome!: string;
  @Field(() => Float) target!: number;
}
@InputType()
export class IkiInput {
  @Field({ nullable: true }) outcome?: string;
  @Field(() => Float, { nullable: true }) target?: number;

  @Field(() => ID, { nullable: true }) id?: string;
  @Field(() => ID) ikuId!: string;
  @Field(() => ID) teamId!: string;
  @Field() name!: string;
}

@ObjectType()
class IndicatorActivity {
  @Field(() => ID) id!: string;
  @Field() name!: string;
  @Field() endDate!: Date;
  @Field(() => Int) target!: number;
  @Field(() => Int) collected!: number;
  @Field() complete!: boolean;
}
@InputType()
export class EmployeeIkiInput {
  @Field({ nullable: true }) outcome?: string;
  @Field(() => Float, { nullable: true }) target?: number;

  @Field(() => ID, { nullable: true }) id?: string;
  @Field(() => ID) ikiId!: string;
  @Field(() => ID) employeeId!: string;
  @Field() name!: string;
}
@ObjectType()
class EmployeeChoice {
  @Field(() => ID) id!: string;
  @Field() name!: string;
}
@ObjectType()
class EmployeeIndicator {
  @Field({ nullable: true }) outcome?: string;
  @Field(() => Float, { nullable: true }) target?: number;

  @Field(() => ID) id!: string;
  @Field() name!: string;
  @Field(() => ID) employeeId!: string;
  @Field() employee!: string;
  @Field(() => [IndicatorActivity]) activities!: IndicatorActivity[];
}
@ObjectType()
class TeamIndicator {
  @Field({ nullable: true }) outcome?: string;
  @Field(() => Float, { nullable: true }) target?: number;

  @Field(() => [EmployeeIndicator]) employees!: EmployeeIndicator[];
  @Field(() => ID) id!: string;
  @Field() name!: string;
  @Field(() => ID) teamId!: string;
  @Field() team!: string;
  @Field() chief!: string;
  @Field() editable!: boolean;
  @Field(() => [IndicatorActivity]) activities!: IndicatorActivity[];
}
@ObjectType()
class AnnualIndicator {
  @Field({ nullable: true }) unit?: string;
  @Field(() => Float, { nullable: true }) pkTarget?: number;
  @Field(() => ID) id!: string;
  @Field() code!: string;
  @Field() name!: string;
  @Field() objective!: string;
  @Field() outcome!: string;
  @Field(() => Float) target!: number;
  @Field(() => Int) total!: number;
  @Field(() => Int) completed!: number;
  @Field(() => Float, { nullable: true }) percent!: number | null;
  @Field() editable!: boolean;
  @Field(() => [TeamIndicator]) items!: TeamIndicator[];
}
@ObjectType()
class IndicatorTeam {
  @Field(() => ID) id!: string;
  @Field() name!: string;
  @Field() chief!: string;
}
@ObjectType()
class IndicatorBoard {
  @Field(() => [EmployeeChoice]) supervisors!: EmployeeChoice[];
  @Field(() => [AnnualIndicator]) indicators!: AnnualIndicator[];
  @Field(() => [IndicatorTeam]) teams!: IndicatorTeam[];
  @Field(() => Int) unlinked!: number;
}
@ObjectType()
class IkiOption {
  @Field(() => ID) id!: string;
  @Field() name!: string;
  @Field() code!: string;
  @Field() ikuName!: string;
  @Field(() => Int) year!: number;
}

type DB = Prisma.TransactionClient;
type ContextUser = { req: { user: { id: string } } };
const bad = (msg: string): never => {
  throw new BadRequestException(msg);
};
function clean(value: string, label: string, limit = 1500) {
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text || text.length > limit)
    bad(label + ' wajib diisi, maksimal ' + limit + ' karakter.');
  return text;
}
function checkYear(year: number) {
  if (!Number.isInteger(year) || year < 1900 || year > 9999)
    bad('Tahun tidak valid.');
}

export async function indicatorAccess(
  db: DB,
  id: string,
  allowFinance = false,
) {
  if (!id) throw new ForbiddenException('Silakan masuk kembali.');
  const user = await db.user.findUnique({
    where: { id },
    select: { roles: true, primaryRole: true },
  });
  if (!user) throw new ForbiddenException('Pengguna tidak ditemukan.');
  const roles = new Set([...user.roles, user.primaryRole]);
  const admin = roles.has('Admin') || roles.has('Superadmin');
  const all = admin || (allowFinance && roles.has('Keuangan'));
  const teams = await db.surveyActivity.findMany({
    where: all ? {} : { chiefId: id },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, chief: { select: { name: true } } },
  });
  if (!all && !teams.length)
    throw new ForbiddenException(
      'Hanya ketua tim, Admin dan Superadmin yang dapat mengelola indikator.',
    );
  const ids = new Set(teams.map((t) => t.id));
  function requireTeam(team: string) {
    if (!ids.has(team))
      throw new ForbiddenException(
        'Tim tidak tersedia atau bukan wewenang Anda.',
      );
  }
  return {
    id,
    admin,
    primaryRole: user.primaryRole,
    teams,
    requireTeam,
    owns: (team: string) => ids.has(team),
  };
}
export async function validateActivityIki(
  db: DB,
  actor: string,
  teamId: string,
  ikiId: string,
  startDate: Date,
  oldTeamId?: string,
) {
  const access = await indicatorAccess(db, actor, true);
  access.requireTeam(teamId);
  if (oldTeamId) access.requireTeam(oldTeamId);
  if (!ikiId?.trim()) bad('Pilih IKI Ketua Tim untuk kegiatan ini.');
  // Lock against concurrent reassignment while attaching an activity.
  await db.$queryRaw`SELECT id FROM "Iki" WHERE id = ${ikiId} FOR UPDATE`;
  const iki = await db.iki.findUnique({
    where: { id: ikiId },
    select: { teamId: true, iku: { select: { year: true } } },
  });
  if (!iki || iki.teamId !== teamId)
    throw new BadRequestException('IKI tidak terdaftar untuk tim ini.');
  if (iki.iku.year !== currentPeriod(new Date(startDate)).year)
    bad('Tahun IKI harus sesuai tahun mulai kegiatan.');
}

export function activityProgress(
  a: {
    id: string;
    name: string;
    endDate: Date;
    targetSample: number;
    UserProgress: { _count: { samples: number } }[];
  },
  now: Date,
) {
  const collected = a.UserProgress.reduce(
    (sum, p) => sum + p._count.samples,
    0,
  );
  return {
    id: a.id,
    name: a.name,
    endDate: a.endDate,
    target: a.targetSample,
    collected,
    complete:
      a.endDate.getTime() <= now.getTime() &&
      a.targetSample > 0 &&
      collected >= a.targetSample,
  };
}
export function totals(activities: { complete: boolean }[]) {
  const total = activities.length,
    completed = activities.filter((a) => a.complete).length;
  return {
    total,
    completed,
    percent: total ? Math.round((completed * 10000) / total) / 100 : null,
  };
}
async function write<T>(db: PrismaService, fn: (tx: DB) => Promise<T>) {
  try {
    return await db.$transaction(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      timeout: 15000,
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === 'P2002' && e.meta?.modelName === 'EmployeeIki')
        bad('Pegawai sudah memiliki IKI pada IKI Ketua Tim ini.');
      if (e.code === 'P2002')
        bad(
          'Kode IKU pada tahun ini atau IKI pada tim dan IKU yang sama sudah terdaftar.',
        );
      if (e.code === 'P2003' || e.code === 'P2014')
        bad('Indikator masih terhubung. Periksa IKI dan kegiatan terkait.');
      if (e.code === 'P2034' || e.code === 'P2025')
        bad('Data berubah. Muat ulang lalu coba lagi.');
    }
    throw e;
  }
}
async function checkIku(
  db: DB,
  id: string,
  access: Awaited<ReturnType<typeof indicatorAccess>>,
) {
  const item = await db.iku.findUnique({
    where: { id },
    include: { items: { select: { teamId: true } } },
  });
  if (!item) throw new NotFoundException('IKU tidak ditemukan.');
  if (
    !access.admin &&
    (item.createdBy !== access.id ||
      item.items.some((i) => !access.owns(i.teamId)))
  )
    throw new ForbiddenException(
      'IKU lintas tim atau milik pengguna lain hanya dapat diubah Admin atau Superadmin.',
    );
  return item;
}

@Resolver()
export class IndicatorResolver {
  constructor(private readonly db: PrismaService) {}
  @Query(() => [IkiOption])
  async teamIndicatorOptions(
    @Context() ctx: ContextUser,
    @Args('teamId', { type: () => ID }) teamId: string,
  ) {
    const access = await indicatorAccess(this.db, ctx.req.user.id, true);
    access.requireTeam(teamId);
    const list = await this.db.iki.findMany({
      where: { teamId },
      include: { iku: true },
      orderBy: { name: 'asc' },
    });
    return list.map((i) => ({
      id: i.id,
      name: i.name,
      year: i.iku.year,
      code: i.iku.code,
      ikuName: i.iku.name,
    }));
  }
  @Query(() => IndicatorBoard)
  async annualIndicators(
    @Context() ctx: ContextUser,
    @Args('year', { type: () => Int }) year: number,
  ) {
    checkYear(year);
    const access = await indicatorAccess(this.db, ctx.req.user.id);
    const now = new Date();
    const [rows, unlinked, supervisors] = await this.db.$transaction([
      this.db.iku.findMany({
        where: { year },
        orderBy: { code: 'asc' },
        include: {
          items: {
            orderBy: { name: 'asc' },
            include: {
              team: {
                select: { name: true, chief: { select: { name: true } } },
              },
              employees: {
                include: {
                  employee: { select: { name: true, primaryRole: true } },
                },
                orderBy: { name: 'asc' },
              },
              links: {
                select: {
                  activity: {
                    select: {
                      id: true,
                      name: true,
                      endDate: true,
                      targetSample: true,
                      UserProgress: {
                        select: {
                          userId: true,
                          superVisorId: true,
                          progressRole: true,
                          _count: {
                            select: {
                              samples: { where: { cacahStatus: 'Selesai' } },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      this.db.subSurveyActivity.count({
        where: {
          indicatorLink: null,
          surveyActivityId: { in: access.teams.map((t) => t.id) },
          startDate: {
            gte: new Date(Date.UTC(year, 0, 1, -7)),
            lt: new Date(Date.UTC(year + 1, 0, 1, -7)),
          },
        },
      }),
      this.db.user.findMany({
        where: { primaryRole: 'Supervisor' },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    const indicators = rows.map((row) => {
      const items = row.items.map((i) => {
        const assignments = new Map<string, Set<string>>();
        const activities = i.links
          .map(({ activity }) => {
            assignments.set(
              activity.id,
              new Set(
                activity.UserProgress.flatMap((p) =>
                  p.progressRole === 'PETUGAS' && p.superVisorId
                    ? [p.userId, p.superVisorId]
                    : [p.userId],
                ),
              ),
            );
            return activityProgress(
              {
                ...activity,
                UserProgress: activity.UserProgress.filter(
                  (p) => p.progressRole === 'PETUGAS',
                ),
              },
              now,
            );
          })
          .sort((a, b) => a.endDate.getTime() - b.endDate.getTime());
        return {
          id: i.id,
          name: i.name,
          teamId: i.teamId,
          outcome: i.outcome,
          target: i.target,
          team: i.team.name,
          chief: i.team.chief.name,
          editable: access.owns(i.teamId),
          activities,
          employees: i.employees.map((e) => ({
            id: e.id,
            name: e.name,
            outcome: e.outcome,
            target: e.target,
            employeeId: e.employeeId,
            employee: e.employee.name,
            activities:
              e.employee.primaryRole === 'Supervisor'
                ? activities.filter((a) =>
                    assignments.get(a.id)?.has(e.employeeId),
                  )
                : [],
          })),
        };
      });
      return {
        ...row,
        items,
        ...totals(items.flatMap((i) => i.activities)),
        editable:
          access.admin ||
          (access.id === row.createdBy && items.every((i) => i.editable)),
      };
    });
    return {
      indicators,
      supervisors,
      unlinked,
      teams: access.teams.map((t) => ({
        id: t.id,
        name: t.name,
        chief: t.chief.name,
      })),
    };
  }
  @Mutation(() => ID)
  async saveIku(@Context() ctx: ContextUser, @Args('input') input: IkuInput) {
    checkYear(input.year);
    if (
      !Number.isFinite(input.target) ||
      input.target < 0 ||
      input.target > 100
    )
      bad('Target kegiatan harus 0–100%.');
    const data = {
      code: clean(input.code, 'Kode IKU', 50).toUpperCase(),
      name: clean(input.name, 'Indikator'),
      objective: clean(input.objective, 'Tujuan'),
      outcome: clean(input.outcome, 'Sasaran'),
      target: input.target,
      unit: unit(input.unit),
      pkTarget: annualTarget(input.pkTarget),
    };
    return write(this.db, async (tx) => {
      const access = await indicatorAccess(tx, ctx.req.user.id);
      if (!input.id)
        return (
          await tx.iku.create({
            data: { ...data, year: input.year, createdBy: access.id },
          })
        ).id;
      const old = await checkIku(tx, input.id, access);
      if (old.year !== input.year) bad('Tahun IKU tidak dapat diubah.');
      return (await tx.iku.update({ where: { id: input.id }, data })).id;
    });
  }
  @Mutation(() => ID)
  async saveIki(@Context() ctx: ContextUser, @Args('input') input: IkiInput) {
    const data = {
      ...contract(input),
      name: clean(input.name, 'IKI', 500),
      teamId: input.teamId,
      ikuId: input.ikuId,
    };
    return write(this.db, async (tx) => {
      const access = await indicatorAccess(tx, ctx.req.user.id);
      access.requireTeam(data.teamId);
      const parent = await tx.iku.findUnique({ where: { id: data.ikuId } });
      if (!parent) throw new NotFoundException('Pilih IKU yang tersedia.');
      if (!input.id) return (await tx.iki.create({ data })).id;
      const old = await tx.iki.findUnique({
        where: { id: input.id },
        include: {
          iku: true,
          _count: { select: { links: true, employees: true, reports: true } },
        },
      });
      if (!old) throw new NotFoundException('IKI tidak ditemukan.');
      access.requireTeam(old.teamId);
      if (old.iku.year !== parent.year)
        bad('Tahun indikator tidak boleh dipindahkan.');
      if (
        (old._count.links || old._count.employees || old._count.reports) &&
        (old.ikuId !== data.ikuId || old.teamId !== data.teamId)
      )
        bad(
          'Pindahkan kegiatan dan IKI Pegawai terkait sebelum mengganti tim atau IKU.',
        );
      return (await tx.iki.update({ where: { id: input.id }, data })).id;
    });
  }
  @Mutation(() => Boolean)
  async deleteIku(
    @Context() ctx: ContextUser,
    @Args('id', { type: () => ID }) id: string,
  ) {
    return write(this.db, async (tx) => {
      const item = await checkIku(
        tx,
        id,
        await indicatorAccess(tx, ctx.req.user.id),
      );
      if (item.items.length)
        bad(
          'IKU masih memiliki ' +
            item.items.length +
            ' IKI. Pindahkan atau hapus IKI terlebih dahulu.',
        );
      await tx.iku.delete({ where: { id } });
      return true;
    });
  }
  @Mutation(() => Boolean)
  async deleteIki(
    @Context() ctx: ContextUser,
    @Args('id', { type: () => ID }) id: string,
  ) {
    return write(this.db, async (tx) => {
      const access = await indicatorAccess(tx, ctx.req.user.id);
      const item = await tx.iki.findUnique({
        where: { id },
        include: {
          _count: { select: { links: true, employees: true, reports: true } },
        },
      });
      if (!item) throw new NotFoundException('IKI tidak ditemukan.');
      access.requireTeam(item.teamId);
      if (item._count.reports)
        bad('IKI memiliki laporan triwulanan dan tidak bisa dihapus.');
      if (item._count.employees)
        bad('IKI Ketua Tim masih memiliki IKI Pegawai.');
      if (item._count.links)
        bad(
          'IKI masih digunakan oleh ' +
            item._count.links +
            ' kegiatan. Ganti IKI pada kegiatan tersebut dahulu.',
        );
      await tx.iki.delete({ where: { id } });
      return true;
    });
  }

  @Mutation(() => ID)
  async saveEmployeeIki(
    @Context() ctx: ContextUser,
    @Args('input') input: EmployeeIkiInput,
  ) {
    const data = {
      ...contract(input),
      name: clean(input.name, 'IKI Pegawai', 500),
      ikiId: input.ikiId,
      employeeId: input.employeeId,
    };
    return write(this.db, async (tx) => {
      const access = await indicatorAccess(tx, ctx.req.user.id);
      const parent = await tx.iki.findUnique({
        where: { id: data.ikiId },
        include: { iku: { select: { year: true } } },
      });
      if (!parent)
        throw new NotFoundException('Pilih IKI Ketua Tim yang tersedia.');
      access.requireTeam(parent.teamId);
      const person = await tx.user.findUnique({
        where: { id: data.employeeId },
        select: { primaryRole: true },
      });
      if (person?.primaryRole !== 'Supervisor')
        bad('Kategori utama harus Pegawai Organik (akses Pengawas).');
      if (!input.id) return (await tx.employeeIki.create({ data })).id;
      const old = await tx.employeeIki.findUnique({
        where: { id: input.id },
        include: { iki: { include: { iku: { select: { year: true } } } } },
      });
      if (!old) throw new NotFoundException('IKI Pegawai tidak ditemukan.');
      access.requireTeam(old.iki.teamId);
      if (old.iki.iku.year !== parent.iku.year)
        bad('Tahun IKI Pegawai tidak boleh berubah.');
      return (await tx.employeeIki.update({ where: { id: input.id }, data }))
        .id;
    });
  }
  @Mutation(() => Boolean)
  async deleteEmployeeIki(
    @Context() ctx: ContextUser,
    @Args('id', { type: () => ID }) id: string,
  ) {
    return write(this.db, async (tx) => {
      const access = await indicatorAccess(tx, ctx.req.user.id);
      const item = await tx.employeeIki.findUnique({
        where: { id },
        include: { iki: { select: { teamId: true } } },
      });
      if (!item) throw new NotFoundException('IKI Pegawai tidak ditemukan.');
      access.requireTeam(item.iki.teamId);
      await tx.employeeIki.delete({ where: { id } });
      return true;
    });
  }

  @Mutation(() => Int)
  async importIndicators(
    @Context() ctx: ContextUser,
    @Args('year', { type: () => Int }) year: number,
    @Args('kind') kind: string,
    @Args('rows', { type: () => [IndicatorImportRow] })
    rows: IndicatorImportRow[],
  ) {
    return write(this.db, (tx) =>
      insertIndicators(tx, ctx.req.user.id, year, kind, rows),
    );
  }
}
