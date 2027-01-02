import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  Args,
  Context,
  Field,
  InputType,
  Float,
  Int,
  Mutation,
  Query,
  Resolver,
} from '@nestjs/graphql';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { period, summarizeWork, Collected, ratio } from './performance-math';
function canReport(
  viewer: { primaryRole: string; roles: string[] },
  actor: string,
  chief: string,
) {
  return (
    viewer.primaryRole !== 'User' &&
    (actor === chief ||
      viewer.primaryRole === 'Superadmin' ||
      viewer.roles.includes('Superadmin'))
  );
}

type Ctx = { req: { user: { id: string } } };
const member = { id: true, name: true, primaryRole: true } as const;
const activity = {
  id: true,
  name: true,
  startDate: true,
  endDate: true,
  targetSample: true,
  UserProgress: {
    select: {
      id: true,
      totalAssigned: true,
      progressRole: true,
      user: { select: member },
      supervisor: { select: member },
    },
  },
} as const;
const teams = {
  id: true,
  name: true,
  chiefId: true,
  chief: { select: { name: true } },
} as const;
const invalid = (m: string): never => {
  throw new BadRequestException(m);
};
@InputType()
export class SurveyQuarterInput {
  @Field() ikiId!: string;
  @Field(() => Int) quarter!: number;
  @Field(() => Int) revision!: number;
  @Field(() => Float) target!: number;
  @Field(() => Float, { nullable: true }) actual?: number;
  @Field() formula!: string;
  @Field() explanation!: string;
  @Field() evidence!: string;
  @Field() issues!: string;
  @Field() solution!: string;
  @Field() followUp!: string;
  @Field() responsible!: string;
  @Field() deadline!: string;
  @Field() previousEvidence!: string;
  @Field() proxy!: string;
}
export function validateReport(input: SurveyQuarterInput) {
  const { ikiId, quarter, revision, target, actual, ...details } = input;
  if (quarter < 1 || quarter > 4 || revision < 0 || !Number.isInteger(quarter))
    invalid('Triwulan atau versi tidak valid.');
  if (
    !Number.isFinite(target) ||
    target < 0 ||
    (actual != null && (!Number.isFinite(actual) || actual < 0))
  )
    invalid('Target dan realisasi harus nol atau lebih.');
  for (const key of Object.keys(details)) {
    const value = String(details[key]).trim();
    if (value.length > 4000)
      invalid('Panjang setiap isian maksimal 4.000 karakter.');
    details[key] = value;
  }
  if (!details.explanation) invalid('Isi penjelasan capaian.');
  for (const url of [
    details.evidence,
    details.previousEvidence,
    details.proxy,
  ]) {
    if (!url) continue;
    try {
      if (!['https:', 'http:'].includes(new URL(url).protocol)) throw Error();
    } catch {
      invalid('Gunakan tautan bukti HTTP atau HTTPS yang valid.');
    }
  }
  const day = details.deadline;
  if (
    day &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day)
  )
    invalid('Tanggal tindak lanjut tidak valid.');
  return { target, actual: actual ?? null, details };
}
@Resolver()
export class SurveyPerformanceResolver {
  constructor(private readonly db: PrismaService) {}
  @Query(() => String)
  async surveyPerformance(
    @Context() ctx: Ctx,
    @Args('year', { type: () => Int }) year: number,
    @Args('choice') choice: string,
  ) {
    if (year < 1900 || year > 9999) invalid('Tahun tidak valid.');
    const actor = ctx.req.user.id;
    const viewer = await this.db.user.findUniqueOrThrow({
      where: { id: actor },
      select: { roles: true, primaryRole: true },
    });
    const partner = viewer.primaryRole === 'User';
    const personal = partner
      ? { UserProgress: { some: { userId: actor } } }
      : {};
    const activitiesOnly = choice === 'activities';
    const exporting = choice === 'annual-export';
    if (exporting && partner)
      throw new ForbiddenException('Ekspor hanya tersedia untuk pegawai.');
    const list =
      activitiesOnly || exporting
        ? []
        : await this.db.iku.findMany({
            where: {
              year,
              ...(partner
                ? {
                    items: {
                      some: { links: { some: { activity: personal } } },
                    },
                  }
                : {}),
            },
            orderBy: { code: 'asc' },
            select: { id: true, name: true, code: true },
          });
    const activitySelect = {
      ...activity,
      UserProgress: {
        ...activity.UserProgress,
        ...(partner ? { where: { userId: actor } } : {}),
      },
    };
    const id =
      choice === 'unlinked' || activitiesOnly || exporting
        ? ''
        : (list.find((x) => x.id === choice)?.id ?? list[0]?.id);
    const now = new Date();
    const range = {
      gte: new Date(Date.UTC(year, 0, 1, -7)),
      lt: new Date(Date.UTC(year + 1, 0, 1, -7)),
    };
    const include = {
      items: {
        orderBy: { name: 'asc' as const },
        include: {
          team: { select: teams },
          employees: {
            where: partner ? { id: { in: [] } } : {},
            include: { employee: { select: member } },
          },
          reports: { where: partner ? { quarter: 0 } : {} },
          links: {
            where: { activity: personal },
            select: { activity: { select: activitySelect } },
          },
        },
      },
    };
    const iku = id
      ? await this.db.iku.findUnique({ where: { id, year }, include })
      : null;
    const parents = exporting
      ? await this.db.iku.findMany({
          where: { year },
          orderBy: { code: 'asc' },
          include,
        })
      : iku
        ? [iku]
        : [];
    const orphan =
      activitiesOnly || choice === 'unlinked'
        ? await this.db.subSurveyActivity.findMany({
            where: {
              ...personal,
              ...(activitiesOnly ? {} : { indicatorLink: null }),
              startDate: range,
            },
            select: { ...activitySelect, surveyActivity: { select: teams } },
          })
        : [];
    const work = parents.length
      ? parents.flatMap((ik) =>
          ik.items.flatMap((i) => i.links.map((l) => l.activity)),
        )
      : orphan;
    const ids = work.map((a) => a.id);
    const counts = ids.length
      ? await this.db.$queryRaw<(Collected & { id: string })[]>(Prisma.sql`
     SELECT b.id, count(*)::int AS done, count(s."geoCapturedAt")::int AS recorded,
       (count(*) FILTER (WHERE s."approvalStatus"='Disetujui'))::int AS approved,
       max(s."geoCapturedAt") AS last
     FROM "UserProgress" b JOIN "UserSample" s ON s."userProgressId"=b.id
     WHERE b."subSurveyActivityId" IN (${Prisma.join(ids)}) AND b."progressRole"='PETUGAS' AND s."cacahStatus"='Selesai'
     GROUP BY b.id`)
      : [];
    const byBlock = new Map(counts.map((x) => [x.id, x]));
    const summarize = (a: (typeof work)[number]) => ({
      ...summarizeWork(a, byBlock, now),
      ...period(a.startDate),
    });
    const groups = parents.map((iku) => ({
      iku: {
        code: iku.code,
        name: iku.name,
        objective: iku.objective,
        outcome: iku.outcome,
        target: iku.pkTarget ?? iku.target,
        unit: iku.unit,
        activityTarget: iku.target,
      },
      items: iku.items.map((i) => {
        const acts = i.links.map((l) => summarize(l.activity));
        const involved = (uid: string) =>
          acts.filter((a) => a.participants.some((p) => p.id === uid));
        const manage = canReport(viewer, actor, i.team.chiefId);
        const mine = involved(actor);
        const employees = i.employees.map((e) => ({
          id: e.id,
          name: e.name,
          outcome: e.outcome,
          target: e.target,
          employee: e.employee.name,
          own: e.employeeId === actor,
          ids:
            e.employee.primaryRole === 'Supervisor'
              ? involved(e.employeeId).map((a) => a.id)
              : [],
        }));
        const reports = i.reports.map((r) => ({
          quarter: r.quarter,
          revision: r.revision,
          target: r.target,
          actual: r.actual,
          vsQuarter: ratio(r.actual, r.target),
          vsYear: ratio(r.actual, iku.pkTarget ?? iku.target),
          updatedAt: r.updatedAt,
          details: manage || mine.length ? r.details : undefined,
        }));
        return {
          id: i.id,
          name: i.name,
          team: i.team.name,
          chief: i.team.chief.name,
          outcome: i.outcome,
          target: i.target,
          manage,
          employees,
          reports,
          acts,
          canChoose: viewer.primaryRole === 'Supervisor',
        };
      }),
    }));
    if (exporting)
      return JSON.stringify({ year, groups }, (key, value) =>
        key === 'participants' ? undefined : value,
      );
    const items =
      groups[0]?.items ??
      Array.from(new Set(orphan.map((a) => a.surveyActivity.id)), (key) => {
        const rows = orphan.filter((a) => a.surveyActivity.id === key),
          team = rows[0].surveyActivity;
        return {
          id: key,
          name: activitiesOnly ? '' : 'Belum terhubung ke IKI',
          team: team.name,
          chief: team.chief.name,
          acts: rows.map(summarize),
          employees: [],
          reports: [],
          options: [],
        };
      });
    if (partner) {
      const mine = items
        .flatMap((item) =>
          item.acts.map((a) => ({
            id: a.id,
            name: a.name,
            start: a.start,
            end: a.end,
            quarter: a.quarter,
            person: a.participants.find((p) => p.id === actor),
          })),
        )
        .filter((a) => a.person);
      return JSON.stringify({
        year,
        list,
        selected: iku?.id ?? 'unlinked',
        personal: mine,
      });
    }
    if (activitiesOnly)
      return JSON.stringify({ year, items, list, selected: 'activities' });
    // Annual scope keeps warnings visible even when a different IKU is selected.
    const superuser =
      viewer.primaryRole === 'Superadmin' ||
      viewer.roles.includes('Superadmin');
    const warnings = !list.length
      ? []
      : await this.db.$queryRaw(Prisma.sql`
      WITH participants AS (
        SELECT DISTINCT a.id AS aid, a.name AS activity, a."surveyActivityId" AS team,
          l."ikiId" AS iki, p.uid
        FROM "SubSurveyActivity" a
        JOIN "UserProgress" b ON b."subSurveyActivityId"=a.id
        CROSS JOIN LATERAL (VALUES (b."userId"),(CASE WHEN b."progressRole"='PETUGAS' THEN b."superVisorId" END)) p(uid)
        JOIN "User" u ON u.id=p.uid AND u."primaryRole"='Supervisor'
        LEFT JOIN "ActivityIki" l ON l."activityId"=a.id
        WHERE a."startDate">=${range.gte} AND a."startDate"<${range.lt}
      ), registered AS (
        SELECT e.id, e."employeeId" AS uid, e."ikiId" AS iki, e.name, i."teamId" AS team
        FROM "EmployeeIki" e JOIN "Iki" i ON i.id=e."ikiId"
        JOIN "Iku" k ON k.id=i."ikuId" AND k.year=${year}
        JOIN "User" u ON u.id=e."employeeId" AND u."primaryRole"='Supervisor'
      )
      SELECT u.name AS employee, u.id=${actor} AS own, p.activity, e.name AS indicator,
        t.name AS team, i.name AS parent, k.code
      FROM participants p FULL JOIN registered e ON e.uid=p.uid AND e.iki=p.iki
      JOIN "User" u ON u.id=coalesce(p.uid,e.uid)
      JOIN "SurveyActivity" t ON t.id=coalesce(p.team,e.team)
      LEFT JOIN "Iki" i ON i.id=coalesce(p.iki,e.iki)
      LEFT JOIN "Iku" k ON k.id=i."ikuId"
      WHERE (e.id IS NULL OR p.aid IS NULL)
        AND (${superuser} OR t."chiefId"=${actor} OR u.id=${actor})
      ORDER BY own DESC, employee, team, activity
    `);
    return JSON.stringify({
      year,
      list,
      warnings,
      iku: iku && {
        id: iku.id,
        code: iku.code,
        name: iku.name,
        objective: iku.objective,
        outcome: iku.outcome,
        target: iku.pkTarget ?? iku.target,
        unit: iku.unit,
        activityTarget: iku.target,
      },
      items,
    });
  }
  @Mutation(() => Boolean)
  async saveSurveyQuarter(
    @Context() ctx: Ctx,
    @Args('input') input: SurveyQuarterInput,
  ) {
    const { ikiId, quarter, revision } = input,
      editor = ctx.req.user.id;
    const data = { ...validateReport(input), editor };
    try {
      return await this.db.$transaction(
        async (tx) => {
          const access = await tx.user.findUniqueOrThrow({
            where: { id: editor },
            select: { primaryRole: true, roles: true },
          });
          if (access.primaryRole === 'User')
            throw new ForbiddenException(
              'Mitra hanya dapat melihat capaian sendiri.',
            );
          const item = await tx.iki.findUniqueOrThrow({
            where: { id: ikiId },
            select: { team: { select: { chiefId: true } } },
          });
          if (!canReport(access, editor, item.team.chiefId))
            throw new ForbiddenException(
              'Hanya Ketua Tim terkait atau Superadmin yang dapat mengisi laporan PK.',
            );
          if (!revision)
            await tx.quarterlyPerformance.create({
              data: { ikiId, quarter, ...data },
            });
          else if (
            !(
              await tx.quarterlyPerformance.updateMany({
                where: { ikiId, quarter, revision },
                data: { ...data, revision: { increment: 1 } },
              })
            ).count
          )
            invalid('Laporan telah berubah. Muat ulang sebelum menyimpan.');
          return true;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (e) {
      if (['P2002', 'P2034'].includes(e?.code))
        invalid('Laporan berubah. Muat ulang terlebih dahulu.');
      throw e;
    }
  }
  @Mutation(() => Boolean)
  async chooseSurveyIki(
    @Context() ctx: Ctx,
    @Args('ikiId') ikiId: string,
    @Args('name') name: string,
    @Args('outcome') outcome: string,
    @Args('target', { type: () => Float }) target: number,
    @Args('expectedId') expectedId: string,
  ) {
    const employeeId = ctx.req.user.id;
    name = name.trim();
    outcome = outcome.trim();
    if (
      !name ||
      name.length > 500 ||
      !outcome ||
      outcome.length > 1500 ||
      !Number.isFinite(target) ||
      target < 0 ||
      target > 100
    )
      invalid('Periksa nama, sasaran dan target IKI.');
    try {
      return await this.db.$transaction(
        async (tx) => {
          const user = await tx.user.findUniqueOrThrow({
            where: { id: employeeId },
            select: { primaryRole: true },
          });
          if (user.primaryRole !== 'Supervisor')
            throw new ForbiddenException(
              'Hanya pegawai organik kategori Pengawas.',
            );
          const parent = await tx.iki.findUnique({
            where: { id: ikiId },
            select: { id: true },
          });
          if (!parent) invalid('Pilih IKI Ketua Tim yang sudah terdaftar.');
          if (expectedId) {
            const changed = await tx.employeeIki.updateMany({
              where: { id: expectedId, employeeId, ikiId },
              data: { name, outcome, target },
            });
            if (!changed.count)
              throw new ForbiddenException(
                'IKI bukan milik Anda atau induk telah berubah.',
              );
          } else
            await tx.employeeIki.create({
              data: { ikiId, employeeId, name, outcome, target },
            });
          return true;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (e) {
      if (['P2002', 'P2034'].includes(e?.code))
        invalid('Pilihan berubah atau sudah ada. Muat ulang indikator.');
      throw e;
    }
  }
}
