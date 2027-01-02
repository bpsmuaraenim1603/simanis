import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { indicatorAccess } from './indicators';

type DB = Prisma.TransactionClient;
function preview(
  name: string,
  counts: Record<string, number>,
  blockers: string[],
  state: unknown,
) {
  const rows = Object.entries(counts).map(([label, count]) => ({
    label,
    count,
  }));
  const revision = createHash('sha256')
    .update(JSON.stringify([name, rows, state]))
    .digest('hex');
  return { name, rows, blockers, revision };
}
export function checkPlan(plan: ReturnType<typeof preview>, revision?: string) {
  if (plan.blockers.length)
    throw new BadRequestException(plan.blockers.join(' '));
  if (!revision || revision !== plan.revision)
    throw new BadRequestException(
      'Data berubah atau belum dikonfirmasi. Buka kembali rincian penghapusan.',
    );
}
export async function deletionPlan(
  db: DB,
  id: string,
  team: boolean,
  actorId: string,
) {
  const access = await indicatorAccess(db, actorId, true);
  const orderBy = { id: 'asc' } as const;
  if (team) access.requireTeam(id);
  const parent = team
    ? await db.surveyActivity.findUnique({
        where: { id },
        include: {
          indicators: {
            orderBy,
            include: {
              employees: {
                orderBy,
                select: { id: true, name: true, employeeId: true },
              },
              reports: {
                orderBy: { quarter: 'asc' },
                select: { quarter: true, revision: true, updatedAt: true },
              },
            },
          },
        },
      })
    : null;
  if (team && !parent) throw new NotFoundException('Tim tidak ditemukan.');
  const activities = await db.subSurveyActivity.findMany({
    where: team ? { surveyActivityId: id } : { id },
    orderBy,
    include: {
      photos: true,
      indicatorLink: true,
      UserProgress: {
        orderBy,
        select: {
          id: true,
          userId: true,
          superVisorId: true,
          progressRole: true,
          lastUpdated: true,
          samples: {
            orderBy,
            select: { id: true, photoPath: true, updatedAt: true },
          },
        },
      },
      SuratTugas: {
        orderBy,
        select: {
          id: true,
          eviLetterPath: true,
          eviFieldUrl: true,
          eviSTUrl: true,
        },
      },
      SubmitSPJ: { orderBy, select: { id: true, eviDocumentPath: true } },
      IssueComment: { orderBy, select: { id: true } },
      ContentIssue: { orderBy, select: { id: true } },
      MonthlyAdminDocRecapItems: { orderBy, select: { id: true } },
    },
  });
  if (!team && !activities.length)
    throw new NotFoundException('Kegiatan tidak ditemukan.');
  for (const a of activities) access.requireTeam(a.surveyActivityId);
  const blockers: string[] = [];
  const active = activities.filter((a) => a.status !== 'SELESAI');
  if (team && active.length)
    blockers.push(
      'Tim masih memiliki kegiatan berjalan: ' +
        active.map((a) => a.name).join(', ') +
        '. Selesaikan atau pindahkan kegiatan tersebut dahulu.',
    );
  for (const a of activities)
    if (
      a.photos?.nextAttempt &&
      !a.photos.failed &&
      a.photos.nextAttempt.getTime() > Date.now()
    )
      blockers.push(
        a.name +
          ': pengarsipan foto sedang berlangsung. Tunggu hingga selesai.',
      );
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
  const list = activities.flatMap((a) => a.UserProgress);
  const samples = list.flatMap((p) => p.samples);
  const letters = activities.flatMap((a) => a.SuratTugas);
  const spjs = activities.flatMap((a) => a.SubmitSPJ);
  const comments = activities.flatMap((a) => a.IssueComment);
  const issues = activities.flatMap((a) => a.ContentIssue);
  const notificationWhere: Prisma.NotificationWhereInput = {
    OR: [
      { targetType: 'SUBSURVEY_ACTIVITY', targetId: { in: ids(activities) } },
      { targetType: 'USER_PROGRESS', targetId: { in: ids(list) } },
      { targetType: 'JOB_LETTER', targetId: { in: ids(letters) } },
      { targetType: 'SUBMIT_SPJ', targetId: { in: ids(spjs) } },
      { targetType: 'CONTENT_ISSUE', targetId: { in: ids(issues) } },
      { targetType: 'ISSUE_COMMENT', targetId: { in: ids(comments) } },
    ],
  };
  const supervisors = new Set<string>(),
    staff = new Set<string>();
  for (const p of list) {
    (p.progressRole === 'PENGAWAS' ? supervisors : staff).add(p.userId);
    if (p.superVisorId) supervisors.add(p.superVisorId);
  }
  const files = activities.map((a) => ({
    id: a.id,
    letters: a.SuratTugas.flatMap((l) => [
      l.eviLetterPath,
      l.eviFieldUrl,
      l.eviSTUrl,
    ]),
    spjs: a.SubmitSPJ.map((s) => s.eviDocumentPath),
    originals: [
      ...new Set([
        ...(a.photos?.pending ?? []),
        ...a.UserProgress.flatMap((p) =>
          p.samples.flatMap((s) => (s.photoPath ? [s.photoPath] : [])),
        ),
      ]),
    ],
    archive: a.photos?.archive,
    checkArchive: !!(
      a.photos?.archive ||
      a.photos?.failed ||
      a.photos?.nextAttempt
    ),
  }));
  const indicators = parent?.indicators ?? [];
  const counts: Record<string, number> = {};
  if (team)
    Object.assign(counts, {
      'Kegiatan selesai': activities.length - active.length,
      'Kegiatan berjalan': active.length,
      'IKI Ketua Tim': indicators.length,
      'IKI Pegawai': indicators.flatMap((i) => i.employees).length,
      'Laporan triwulan': indicators.flatMap((i) => i.reports).length,
    });
  const plan = preview(
    parent?.name ?? activities[0].name,
    {
      ...counts,
      Pengawas: supervisors.size,
      Petugas: staff.size,
      'Catatan progres': list.length,
      Sampel: samples.length,
      'Foto satuan': files.reduce((n, f) => n + f.originals.length, 0),
      'Arsip ZIP': files.filter((f) => f.archive).length,
      'Surat tugas': letters.length,
      'Pengajuan SPJ': spjs.length,
      Permasalahan: issues.length,
      Komentar: comments.length,
      'Detail rekap bulanan': activities.flatMap(
        (a) => a.MonthlyAdminDocRecapItems,
      ).length,
      'Kaitan IKI': activities.filter((a) => a.indicatorLink).length,
      Notifikasi: await db.notification.count({ where: notificationWhere }),
    },
    blockers,
    [parent, activities],
  );
  return {
    plan,
    notificationWhere,
    files,
    activityIds: ids(activities),
    ikiIds: ids(indicators),
  };
}
