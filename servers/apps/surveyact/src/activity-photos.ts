import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma, PrismaClient, ActivityPhotos } from '@prisma/client';
import { SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import JSZip = require('jszip');

type DB = Prisma.TransactionClient;
export const bucketName = () =>
  process.env.SUPABASE_SAMPLE_BUCKET || 'sample-photos';
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
export function photoFields(row?: ActivityPhotos | null) {
  return {
    photoPolicy: row?.policy ?? 'OPSIONAL',
    photosArchived: !!row?.archive,
    archivedCount: row?.total ?? 0,
    archiveQueued: !!row?.nextAttempt,
    archiveFailed: !!row?.failed,
    cleanupPending: !!row?.pending.length,
  };
}

export async function lockPhotos(tx: DB, id: string) {
  await tx.$queryRaw`SELECT id FROM "SubSurveyActivity" WHERE id = ${id} FOR UPDATE`;
  return tx.activityPhotos.findUnique({ where: { activityId: id } });
}

async function authorize(db: DB, id: string, actor: string, download = false) {
  if (!actor) throw new ForbiddenException();
  const activity = await db.subSurveyActivity.findUniqueOrThrow({
    where: { id },
    select: { status: true, surveyActivity: { select: { chiefId: true } } },
  });
  if (activity.surveyActivity.chiefId !== actor) {
    const u = await db.user.findUnique({
      where: { id: actor },
      select: { primaryRole: true, roles: true },
    });
    if (u?.primaryRole !== 'Superadmin' && !u?.roles.includes('Superadmin')) {
      if (
        download &&
        (await db.userProgress.count({
          where: {
            subSurveyActivityId: id,
            OR: [
              { superVisorId: actor },
              { progressRole: 'PENGAWAS', userId: actor },
            ],
          },
        }))
      )
        return activity;
      throw new ForbiddenException(
        'Anda tidak berwenang mengakses foto kegiatan ini.',
      );
    }
  }
  return activity;
}

export async function setPolicy(
  tx: DB,
  id: string,
  policy: string | undefined,
  actor: string,
) {
  if (policy == null) return;
  if (!['WAJIB', 'OPSIONAL', 'TIDAK_PERLU'].includes(policy))
    throw new BadRequestException('Pengaturan foto tidak valid.');
  const row = await lockPhotos(tx, id);
  if ((row?.policy ?? 'OPSIONAL') === policy) return;
  await authorize(tx, id, actor);
  if (row?.archive) throw new BadRequestException('Foto telah diarsipkan.');
  await tx.activityPhotos.upsert({
    where: { activityId: id },
    create: { activityId: id, policy },
    update: { policy },
  });
}

export function enforce(
  policy: string,
  done: boolean,
  hasPhoto: boolean,
  uploading: boolean,
  archived: boolean,
) {
  if (archived && (uploading || done))
    throw new BadRequestException('Foto kegiatan telah diarsipkan.');
  if (policy === 'TIDAK_PERLU' && uploading)
    throw new BadRequestException('Unggahan foto dinonaktifkan.');
  if (policy === 'WAJIB' && done && !hasPhoto)
    throw new BadRequestException(
      'Foto wajib dilampirkan sebelum sampel selesai atau disetujui.',
    );
}

function photos(db: DB, id: string) {
  return db.userSample.findMany({
    where: {
      userProgress: { subSurveyActivityId: id },
      photoPath: { not: null },
    },
    select: {
      id: true,
      photoPath: true,
      nus: true,
      userProgress: {
        select: {
          userId: true,
          blockCount: true,
          user: { select: { name: true } },
        },
      },
    },
    orderBy: { id: 'asc' },
  });
}

type Bucket = ReturnType<SupabaseClient['storage']['from']>;
async function read(bucket: Bucket, key: string) {
  const { data, error } = await bucket.download(key);
  if (error || !data?.size)
    throw new BadRequestException(
      'Berkas tidak dapat dibaca. Periksa penyimpanan foto.',
    );
  return Buffer.from(await data.arrayBuffer());
}

export async function pack(
  bucket: Bucket,
  id: string,
  rows: Awaited<ReturnType<typeof photos>>,
  archive = 'activities/' + id + '/foto.zip',
) {
  if (!rows.length)
    throw new BadRequestException('Belum ada foto untuk diarsipkan.');
  const zip = new JSZip();
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9 _-]/g, '_').slice(0, 55);
  let size = 0;
  for (const row of rows) {
    const key = row.photoPath!;
    if (
      !key.startsWith('samples/' + id + '/') ||
      !/^samples\/[\w-]+\/[\w-]+\/[\w-]+\/[\w-]+\.(jpg|jpeg|png)$/i.test(key)
    )
      throw new BadRequestException(
        'Lokasi berkas foto tidak sesuai kegiatan.',
      );
    const bytes = await read(bucket, key);
    size += bytes.length;
    if (size > 256 * 1024 * 1024)
      throw new BadRequestException(
        'Ukuran foto melebihi batas arsip 256 MB. Foto satuan tetap disimpan.',
      );
    const up = row.userProgress;
    const name =
      clean(up.user.name) +
      '_Blok-' +
      clean(up.blockCount || '-') +
      '_NUS-' +
      clean(row.nus) +
      '_' +
      row.id +
      key.slice(key.lastIndexOf('.'));
    zip.file(name, bytes);
  }
  const content = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 3 },
  });

  const { error } = await bucket.upload(archive, content, {
    contentType: 'application/zip',
    upsert: true,
  });
  if (error)
    throw new BadRequestException(
      'ZIP gagal disimpan. Periksa batas ukuran dan kapasitas penyimpanan. Foto asli tetap tersedia.',
    );
  const digest = hash(content);
  {
    const saved = await read(bucket, archive);
    if (hash(saved) !== digest)
      throw new BadRequestException('Verifikasi ZIP gagal.');
    const check = await JSZip.loadAsync(saved, { checkCRC32: true });
    if (Object.keys(check.files).length !== rows.length)
      throw new BadRequestException('ZIP tidak lengkap.');
  }
  return {
    archive,
    digest,
    total: rows.length,
    archivedAt: new Date(),
    pending: rows.map((r) => r.photoPath!),
  };
}

async function markFailed(db: DB, row: ActivityPhotos) {
  await db.activityPhotos.updateMany({
    where: {
      activityId: row.activityId,
      archive: row.archive,
      digest: row.digest,
    },
    data: { failed: true },
  });
}

export async function archiveState(
  db: DB,
  sb: SupabaseClient,
  row: ActivityPhotos | null,
  hasPhotos: boolean,
) {
  let state = hasPhotos ? 'BELUM' : 'KOSONG';
  if (row?.archive) {
    try {
      const exists = await sb.storage.from(bucketName()).exists(row.archive);
      state = !exists.data
        ? 'HILANG'
        : row.failed || !row.digest
          ? 'GAGAL'
          : 'SIAP';
    } catch {
      state = 'TIDAK_TERPERIKSA';
    }
    if (state === 'HILANG' && !row.failed) await markFailed(db, row);
  } else if (row?.failed) state = 'GAGAL';
  const ready = state === 'SIAP';
  return {
    ...photoFields(row),
    archiveState: state,
    originalCount: row?.pending.length ?? 0,
    archiveDigest: ready ? row?.digest : null,
    photosArchived: ready,
    archiveFailed: ['HILANG', 'GAGAL', 'TIDAK_TERPERIKSA'].includes(state),
  };
}

export async function requestArchive(
  db: PrismaClient,
  sb: SupabaseClient,
  id: string,
  actor: string,
) {
  await authorize(db, id, actor);
  const row = await db.activityPhotos.findUnique({ where: { activityId: id } });
  if (
    row?.archive &&
    !row.failed &&
    (await sb.storage.from(bucketName()).exists(row.archive)).data
  )
    return 'Arsip sudah tersedia. ZIP tetap satu.';
  return db.$transaction(async (tx) => {
    const current = await lockPhotos(tx, id);
    const activity = await authorize(tx, id, actor);
    if (activity.status !== 'SELESAI')
      throw new BadRequestException('Kegiatan belum selesai.');
    if (current?.digest !== row?.digest)
      throw new BadRequestException(
        'Arsip berubah. Muat ulang daftar kegiatan.',
      );
    if (current?.nextAttempt) return 'Arsip sudah masuk antrean.';
    if (current?.archive && !current.pending.length)
      throw new BadRequestException(
        'Foto satuan sudah dihapus. Pulihkan ZIP dari cadangan.',
      );
    if (!current?.archive && !(await photos(tx, id)).length)
      throw new BadRequestException('Tidak ada foto untuk diarsipkan.');
    const nextAttempt = new Date();
    await tx.activityPhotos.upsert({
      where: { activityId: id },
      create: { activityId: id, nextAttempt },
      update: { nextAttempt },
    });
    return 'Pengarsipan dijadwalkan. Foto satuan tetap disimpan.';
  });
}

async function verified(bucket: Bucket, row: ActivityPhotos) {
  if (!row.archive || !row.digest || !row.total)
    throw new BadRequestException('Arsip belum tersedia.');
  const data = await read(bucket, row.archive);
  if (hash(data) !== row.digest)
    throw new BadRequestException('Isi ZIP berubah.');
  const zip = await JSZip.loadAsync(data, { checkCRC32: true });
  if (Object.keys(zip.files).length !== row.total)
    throw new BadRequestException('ZIP tidak lengkap.');
  return zip;
}

// The pending keys are the retained originals. They are never a deletion queue.
async function restoreRows(db: DB, id: string, row: ActivityPhotos) {
  if (!row.pending.length || row.pending.length !== row.total)
    throw new BadRequestException(
      'Foto satuan tidak lengkap. Pulihkan ZIP dari cadangan.',
    );
  const saved = await db.userSample.findMany({
    where: {
      userProgress: { subSurveyActivityId: id },
      id: { in: row.pending.map((key) => key.split('/')[3]) },
    },
    select: {
      id: true,
      nus: true,
      userProgress: {
        select: {
          userId: true,
          blockCount: true,
          user: { select: { name: true } },
        },
      },
    },
  });
  const byId = new Map(saved.map((s) => [s.id, s]));
  return row.pending.map((photoPath) => {
    const [, , userId, sampleId] = photoPath.split('/');
    return {
      ...(byId.get(sampleId) ?? {
        id: sampleId,
        nus: '-',
        userProgress: { userId, blockCount: null, user: { name: 'Foto' } },
      }),
      photoPath,
    };
  });
}

export async function archiveActivity(
  db: PrismaClient,
  sb: SupabaseClient,
  id: string,
  actor?: string,
  lease?: Date,
) {
  const activity =
    actor === undefined
      ? await db.subSurveyActivity.findUniqueOrThrow({ where: { id } })
      : await authorize(db, id, actor);
  if (activity.status !== 'SELESAI')
    throw new BadRequestException('Status kegiatan belum SELESAI.');
  const bucket = sb.storage.from(bucketName());
  const row = await db.activityPhotos.findUnique({ where: { activityId: id } });
  if (row?.archive) {
    const { data: exists } = await bucket.exists(row.archive);
    if (exists) {
      try {
        await verified(bucket, row);
        return true;
      } catch (error) {
        // A network failure must not replace a good ZIP.
        if (
          !(error instanceof BadRequestException) ||
          error.message !== 'Isi ZIP berubah.'
        )
          throw error;
      }
    }
  }
  const before = row?.archive
    ? await restoreRows(db, id, row)
    : await photos(db, id);
  if (!before.length) return true;
  const data = await pack(bucket, id, before, row?.archive ?? undefined);
  await db.$transaction(
    async (tx) => {
      const current = await lockPhotos(tx, id);
      if (
        current?.digest !== row?.digest ||
        (lease && current?.nextAttempt?.getTime() !== lease.getTime()) ||
        (await tx.subSurveyActivity.findUniqueOrThrow({ where: { id } }))
          .status !== 'SELESAI'
      )
        throw new BadRequestException(
          'Kegiatan berubah. Periksa arsip kembali.',
        );
      if (!row?.archive) {
        if (JSON.stringify(await photos(tx, id)) !== JSON.stringify(before))
          throw new BadRequestException('Daftar foto berubah.');
        // Keep the files in storage, but stop exposing individual signed URLs.
        const detached = await tx.userSample.updateMany({
          where: {
            userProgress: { subSurveyActivityId: id },
            photoPath: { not: null },
          },
          data: { photoPath: null },
        });
        if (detached.count !== before.length)
          throw new BadRequestException('Jumlah foto berubah.');
      }
      await tx.activityPhotos.upsert({
        where: { activityId: id },
        create: { activityId: id, ...data },
        update: data,
      });
    },
    { isolationLevel: 'Serializable', timeout: 20000 },
  );
  return true;
}

export async function deleteOriginals(
  db: PrismaClient,
  sb: SupabaseClient,
  id: string,
  actor: string,
  digest: string,
) {
  const activity = await authorize(db, id, actor);
  const row = await db.activityPhotos.findUnique({ where: { activityId: id } });
  if (
    activity.status !== 'SELESAI' ||
    !row?.archive ||
    row.failed ||
    row.nextAttempt ||
    !digest ||
    row.digest !== digest
  )
    throw new BadRequestException(
      'Arsip belum siap atau sudah berubah. Muat ulang daftar kegiatan.',
    );
  if (!row.pending.length) return true;
  const bucket = sb.storage.from(bucketName());
  let zip: JSZip;
  try {
    zip = await verified(bucket, row);
  } catch {
    await markFailed(db, row);
    throw new BadRequestException(
      'ZIP tidak ditemukan atau gagal diverifikasi. Foto tidak dihapus.',
    );
  }
  const names = Object.keys(zip.files);
  for (const key of row.pending) {
    const parts = key.split('/');
    if (
      parts[1] !== id ||
      !/^samples\/[\w-]+\/[\w-]+\/[\w-]+\/[\w-]+\.(jpg|jpeg|png)$/i.test(key) ||
      !names.some((n) =>
        n.endsWith('_' + parts[3] + key.slice(key.lastIndexOf('.'))),
      )
    )
      throw new BadRequestException(
        'Foto tidak cocok dengan isi ZIP. Penghapusan dibatalkan.',
      );
  }
  for (let i = 0; i < row.pending.length; i += 100) {
    const batch = row.pending.slice(i, i + 100);
    const { error } = await bucket.remove(batch);
    if (error)
      throw new BadRequestException(
        'Penghapusan terhenti. ZIP aman. Silakan ulangi penghapusan manual.',
      );
    const remaining = row.pending.slice(i + 100);
    const updated = await db.activityPhotos.updateMany({
      where: {
        activityId: id,
        digest,
        archive: row.archive,
        pending: { equals: row.pending.slice(i) },
      },
      data: { pending: remaining },
    });
    if (!updated.count)
      throw new BadRequestException('Daftar foto berubah. Muat ulang halaman.');
  }
  return true;
}

export async function downloadActivity(
  db: DB,
  sb: SupabaseClient,
  id: string,
  actor: string,
) {
  await authorize(db, id, actor, true);
  const row = await db.activityPhotos.findUnique({ where: { activityId: id } });
  if (!row?.archive || row.failed)
    throw new BadRequestException('ZIP belum tersedia.');
  if (!(await sb.storage.from(bucketName()).exists(row.archive)).data) {
    await markFailed(db, row);
    throw new BadRequestException(
      'ZIP tidak ditemukan. Periksa status arsip kegiatan.',
    );
  }
  const { data, error } = await sb.storage
    .from(bucketName())
    .createSignedUrl(row.archive, 300, { download: 'Foto-' + id + '.zip' });
  if (error || !data)
    throw new BadRequestException('Gagal membuat tautan unduh.');
  return data.signedUrl;
}

export async function queuePhotos(
  tx: DB,
  id: string,
  status: string,
  oldStatus: string,
) {
  if (status === oldStatus) return;
  if (status !== 'SELESAI') {
    await tx.activityPhotos.updateMany({
      where: { activityId: id },
      data: { nextAttempt: null, failed: false },
    });
    return;
  }
  const nextAttempt = new Date();
  await tx.activityPhotos.upsert({
    where: { activityId: id },
    create: { activityId: id, nextAttempt },
    update: { nextAttempt },
  });
}

// A database lease keeps multiple PM2 workers from processing the same ZIP.
export async function processQueue(db: PrismaClient, sb: SupabaseClient) {
  const now = new Date();
  const rows = await db.activityPhotos.findMany({
    where: { nextAttempt: { lte: now }, activity: { status: 'SELESAI' } },
    orderBy: { nextAttempt: 'asc' },
    select: { activityId: true },
    take: 4,
  });
  for (const { activityId } of rows) {
    const lease = new Date(Date.now() + 30 * 60_000);
    const claim = await db.activityPhotos.updateMany({
      where: { activityId, nextAttempt: { lte: now } },
      data: { nextAttempt: lease },
    });
    if (!claim.count) continue;
    try {
      await archiveActivity(db, sb, activityId, undefined, lease);
      await db.activityPhotos.updateMany({
        where: { activityId, nextAttempt: lease },
        data: { nextAttempt: null, failed: false },
      });
    } catch (error) {
      await db.activityPhotos.updateMany({
        where: { activityId, nextAttempt: lease },
        data: { failed: true, nextAttempt: new Date(Date.now() + 15 * 60_000) },
      });
      console.error(
        'Arsip foto gagal',
        activityId,
        error instanceof BadRequestException
          ? error.message
          : 'Periksa koneksi penyimpanan',
      );
    }
  }
}
