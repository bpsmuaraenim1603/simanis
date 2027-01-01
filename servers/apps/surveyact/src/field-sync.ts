import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma, UserProgress } from '@prisma/client';
import { PatchUserSamplesDTO } from './dto/surveyact.dto';

export type SyncRequest = {
  owner: string;
  activityId: string;
  expected: string;
  review: boolean;
};

export async function canReview(
  db: Prisma.TransactionClient,
  actorId: string,
  supervisor: string | null,
) {
  const actor = await db.user.findUnique({
    where: { id: actorId },
    select: { primaryRole: true, roles: true },
  });
  const roles = new Set<string>(
    actor ? [...actor.roles, actor.primaryRole] : [],
  );
  return (
    roles.has('Superadmin') ||
    (supervisor === actorId && (roles.has('Supervisor') || roles.has('Admin')))
  );
}

// Validate again under the assignment lock, including on retries after a lost response.
export async function checkSync(
  db: Prisma.TransactionClient,
  up: UserProgress,
  actorId: string | undefined,
  input: PatchUserSamplesDTO,
  request: SyncRequest,
  file: boolean,
) {
  const update = input.updateSamples?.[0],
    create = input.createSamples?.[0];
  if (
    !actorId ||
    request.owner !== actorId ||
    request.activityId !== up.subSurveyActivityId ||
    up.progressRole !== 'PETUGAS' ||
    (request.review
      ? !(await canReview(db, actorId, up.superVisorId))
      : up.userId !== actorId)
  )
    throw new ForbiddenException(
      'Akun atau penugasan sudah berubah. Periksa kembali penugasan.',
    );
  if (
    (input.updateSamples?.length ?? 0) + (input.createSamples?.length ?? 0) !==
      1 ||
    input.deleteSampleIds?.length
  )
    throw new BadRequestException('Kirim satu sampel per permintaan.');
  if (request.review) {
    if (
      !update ||
      file ||
      !update.approvalStatus ||
      Object.entries(update).some(
        ([k, v]) => v !== undefined && !['id', 'approvalStatus'].includes(k),
      )
    )
      throw new BadRequestException(
        'Pengawas hanya dapat mengubah persetujuan.',
      );
  } else {
    const row = update ?? create;
    if (
      row?.cacahStatus !== 'Selesai' ||
      row.approvalStatus !== 'Menunggu' ||
      !row.identity?.trim() ||
      !row.geoCapturedAt ||
      update?.photoPath !== undefined
    )
      throw new BadRequestException('Data pencacahan tidak lengkap.');
  }
  const prev = await db.userSample.findFirst({
    where: {
      userProgressId: up.id,
      ...(update ? { id: update.id } : { nus: create!.nus }),
    },
  });
  const row = update ?? create!;
  if (
    prev &&
    !request.review &&
    prev.geoCapturedAt?.getTime() === row.geoCapturedAt?.getTime() &&
    prev.identity === row.identity &&
    prev.cacahStatus === 'Selesai' &&
    prev.geoLat === (row.geoLat ?? null) &&
    prev.geoLng === (row.geoLng ?? null) &&
    (!file || !!prev.photoPath)
  )
    return prev;
  if (create && prev)
    throw new BadRequestException(
      'Nomor sampel sudah digunakan. Periksa blok dan masukkan ulang dengan nomor baru.',
    );
  if (update && (!prev || prev.updatedAt.toISOString() !== request.expected)) {
    if (
      request.review &&
      prev?.approvalStatus === update.approvalStatus &&
      prev?.cacahStatus === 'Selesai'
    )
      return prev;
    throw new BadRequestException(
      'Sampel berubah di server. Periksa data terbaru sebelum mengisi ulang.',
    );
  }
  if (request.review && prev?.cacahStatus !== 'Selesai')
    throw new BadRequestException('Sampel belum selesai dicacah.');
  if (!request.review && prev?.approvalStatus === 'Disetujui')
    throw new BadRequestException('Sampel sudah disetujui.');
  if (
    !request.review &&
    (
      await db.subSurveyActivity.findUniqueOrThrow({
        where: { id: request.activityId },
        select: { status: true },
      })
    ).status === 'SELESAI'
  )
    throw new BadRequestException('Kegiatan sudah selesai. Hubungi ketua tim.');
  return null;
}
