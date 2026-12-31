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
export async function teamPlan(db: DB, id: string) {
  const team = await db.surveyActivity.findUnique({ where: { id } });
  if (!team) throw new NotFoundException('Tim tidak ditemukan.');
  const [iki, activities] = await Promise.all([
    db.iki.count({ where: { teamId: id } }),
    db.subSurveyActivity.count({ where: { surveyActivityId: id } }),
  ]);
  const blockers: string[] = [];
  if (iki)
    blockers.push(
      'Tim masih memiliki IKI Ketua Tim. Kelola IKI terkait terlebih dahulu.',
    );
  if (activities)
    blockers.push(
      'Tim masih memiliki kegiatan. Pindahkan atau hapus kegiatan satu per satu terlebih dahulu.',
    );
  return preview(
    team.name,
    { Kegiatan: activities, 'IKI Ketua Tim': iki },
    blockers,
    team,
  );
}
export async function activityPlan(db: DB, id: string, actorId: string) {
  const access = await indicatorAccess(db, actorId, true);
  const byId = { id: 'asc' } as const;
  const a = await db.subSurveyActivity.findUnique({
    where: { id },
    include: {
      photos: true,
      indicatorLink: true,
      UserProgress: {
        orderBy: byId,
        select: {
          id: true,
          userId: true,
          superVisorId: true,
          progressRole: true,
          lastUpdated: true,
        },
      },
      SuratTugas: {
        orderBy: byId,
        select: {
          id: true,
          eviLetterPath: true,
          eviFieldUrl: true,
          eviSTUrl: true,
        },
      },
      SubmitSPJ: { orderBy: byId, select: { id: true, eviDocumentPath: true } },
      IssueComment: { orderBy: byId, select: { id: true } },
      ContentIssue: { orderBy: byId, select: { id: true } },
      MonthlyAdminDocRecapItems: { orderBy: byId, select: { id: true } },
    },
  });
  if (!a) throw new NotFoundException('Kegiatan tidak ditemukan.');
  access.requireTeam(a.surveyActivityId);
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
  const where = { userProgress: { subSurveyActivityId: id } };
  const notificationWhere: Prisma.NotificationWhereInput = {
    OR: [
      { targetType: 'SUBSURVEY_ACTIVITY', targetId: id },
      { targetType: 'USER_PROGRESS', targetId: { in: ids(a.UserProgress) } },
      { targetType: 'JOB_LETTER', targetId: { in: ids(a.SuratTugas) } },
      { targetType: 'SUBMIT_SPJ', targetId: { in: ids(a.SubmitSPJ) } },
      { targetType: 'CONTENT_ISSUE', targetId: { in: ids(a.ContentIssue) } },
      { targetType: 'ISSUE_COMMENT', targetId: { in: ids(a.IssueComment) } },
    ],
  };
  const [samples, photos, notifications] = await Promise.all([
    db.userSample.count({ where }),
    db.userSample.count({ where: { ...where, photoPath: { not: null } } }),
    db.notification.count({ where: notificationWhere }),
  ]);
  const originals = photos + (a.photos?.pending.length ?? 0);
  const blockers: string[] = [];
  if (originals && !a.photos?.archive)
    blockers.push(
      'Masih ada foto satuan. Selesaikan kegiatan dan arsipkan foto terlebih dahulu.',
    );
  if (a.photos?.archive)
    blockers.push(
      'Masih ada arsip ZIP. Pastikan salinannya lengkap di Drive kantor, hapus foto satuan yang tersisa, lalu selesaikan penghapusan ZIP.',
    );
  if (a.photos?.nextAttempt)
    blockers.push(
      'Pengarsipan masih dalam antrean atau sedang berlangsung. Tunggu hingga selesai.',
    );
  const supervisors = new Set<string>(),
    staff = new Set<string>();
  for (const p of a.UserProgress) {
    (p.progressRole === 'PENGAWAS' ? supervisors : staff).add(p.userId);
    if (p.superVisorId) supervisors.add(p.superVisorId);
  }
  const plan = preview(
    a.name,
    {
      Pengawas: supervisors.size,
      Petugas: staff.size,
      'Catatan progres': a.UserProgress.length,
      Sampel: samples,
      'Foto satuan': originals,
      'Arsip ZIP': Number(!!a.photos?.archive),
      'Surat tugas': a.SuratTugas.length,
      'Pengajuan SPJ': a.SubmitSPJ.length,
      Permasalahan: a.ContentIssue.length,
      Komentar: a.IssueComment.length,
      'Detail rekap bulanan': a.MonthlyAdminDocRecapItems.length,
      'Kaitan IKI': Number(!!a.indicatorLink),
      Notifikasi: notifications,
    },
    blockers,
    a,
  );
  return {
    plan,
    notificationWhere,
    letters: a.SuratTugas.flatMap((r) => [
      r.eviLetterPath,
      r.eviFieldUrl,
      r.eviSTUrl,
    ]),
    spjs: a.SubmitSPJ.map((r) => r.eviDocumentPath),
  };
}
