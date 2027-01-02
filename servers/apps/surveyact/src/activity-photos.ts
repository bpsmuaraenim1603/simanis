import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma, PrismaClient, ActivityPhotos } from '@prisma/client';
import { SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import JSZip = require('jszip');

type DB = Prisma.TransactionClient;
export const bucketName = () =>
  process.env.SUPABASE_SAMPLE_BUCKET || 'sample-photos';
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
// Epoch means ready to run once. A positive timestamp is the active worker's
// lease. An expired lease requires an explicit retry, never a second run.
const readyOnce = new Date(0);
function busy(row?: ActivityPhotos | null) {
  return (
    !!row?.nextAttempt &&
    !row.failed &&
    (row.nextAttempt.getTime() === 0 || row.nextAttempt.getTime() > Date.now())
  );
}
function unsuccessful(row?: ActivityPhotos | null) {
  return !!row?.failed || (!!row?.nextAttempt && !busy(row));
}
export function photoFields(row?: ActivityPhotos | null) {
  return {
    photoPolicy: row?.policy ?? 'OPSIONAL',
    photosArchived: !!row?.archive && !row.archiveDeleteStartedAt,
    archiveState: row?.archiveDeletedAt
      ? 'DIHAPUS'
      : row?.archiveDeleteStartedAt
        ? 'PENGHAPUSAN'
        : undefined,
    archivedCount: row?.total ?? 0,
    archiveQueued: busy(row),
    archiveFailed: unsuccessful(row),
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
  if (row?.archive || row?.archiveDeletedAt)
    throw new BadRequestException('Foto telah diarsipkan.');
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

// Store a single ZIP as ordered byte ranges when it exceeds the upload budget.
const partSize = 4 * 1024 * 1024;
type Part = { key: string; sha: string; size: number };
type Index = { names: string[]; parts: Part[] };
const indexSuffix = '.parts.json';
const isSplit = (key: string) => key.endsWith(indexSuffix);
async function indexOfArchive(bucket: Bucket, row: ActivityPhotos) {
  const raw = await read(bucket, row.archive!);
  if (hash(raw) !== row.digest)
    throw new BadRequestException('Isi ZIP berubah.');
  const index = JSON.parse(raw.toString()) as Index;
  if (index.names.length !== row.total || !index.parts.length)
    throw new BadRequestException('ZIP tidak lengkap.');
  return index;
}

async function available(bucket: Bucket, row: ActivityPhotos) {
  if (!row.archive || !(await bucket.exists(row.archive)).data) return false;
  if (!isSplit(row.archive)) return true;
  const index = await indexOfArchive(bucket, row);
  for (let i = 0; i < index.parts.length; i += 6) {
    const group = await Promise.all(
      index.parts.slice(i, i + 6).map((p) => bucket.exists(p.key)),
    );
    if (group.some((check) => !check.data)) return false;
  }
  return true;
}

async function storeBytes(
  bucket: Bucket,
  key: string,
  bytes: Buffer,
  type: string,
) {
  const sha = hash(bytes);
  // Deterministic names and contents let a manual retry reuse verified ranges.
  if ((await bucket.exists(key)).data && hash(await read(bucket, key)) === sha)
    return sha;
  const { error } = await bucket.upload(key, bytes, {
    contentType: type,
    upsert: true,
  });
  if (error)
    throw new BadRequestException(
      'Penyimpanan arsip gagal. ' + error.message.slice(0, 150),
    );
  if (hash(await read(bucket, key)) !== sha)
    throw new BadRequestException('Verifikasi unggahan gagal.');
  return sha;
}

export async function pack(
  bucket: Bucket,
  id: string,
  rows: Awaited<ReturnType<typeof photos>>,
  previous?: string,
) {
  if (!rows.length || rows.length >= 65535)
    throw new BadRequestException('Jumlah foto di luar kapasitas ZIP.');
  const base =
    previous?.replace(/\.parts\.json$/, '') ?? 'activities/' + id + '/foto.zip';
  const zip = new JSZip();
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9 _-]/g, '_').slice(0, 55);
  const index: Index = { names: [], parts: [] };
  for (const row of rows) {
    const key = row.photoPath!;
    if (
      !key.startsWith('samples/' + id + '/') ||
      !/^samples\/[\w-]+\/[\w-]+\/[\w-]+\/[\w-]+\.(jpg|jpeg|png)$/i.test(key)
    )
      throw new BadRequestException(
        'Lokasi berkas foto tidak sesuai kegiatan.',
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
    index.names.push(name);
    // JSZip resumes one source at a time. No eager download of all images.
    const source = Readable.from(
      (async function* () {
        yield await read(bucket, key);
      })(),
      { objectMode: false },
    );
    zip.file(name, source, { date: new Date('2000-01-01T00:00:00Z') });
  }
  if (Object.keys(zip.files).length !== rows.length)
    throw new BadRequestException('Nama foto ganda.');
  let buffer = Buffer.allocUnsafe(partSize),
    used = 0,
    total = 0;
  async function flush() {
    const key = base + '.part-' + index.parts.length;
    const sha = await storeBytes(
      bucket,
      key,
      buffer.subarray(0, used),
      'application/octet-stream',
    );
    index.parts.push({ key, sha, size: used });
    buffer = Buffer.allocUnsafe(partSize);
    used = 0;
  }
  async function consume(bytes: Buffer) {
    total += bytes.length;
    if (total >= 0xffffffff)
      throw new BadRequestException('Ukuran melebihi batas ZIP standar 4 GiB.');
    for (let offset = 0; offset < bytes.length; ) {
      if (used === partSize) await flush();
      const n = bytes.copy(
        buffer,
        used,
        offset,
        offset + Math.min(partSize - used, bytes.length - offset),
      );
      offset += n;
      used += n;
    }
  }
  const output = zip.generateNodeStream({
    streamFiles: true,
    compression: 'DEFLATE',
    compressionOptions: { level: 1 },
  });
  await pipeline(
    output,
    new Writable({
      write(bytes, _, done) {
        consume(bytes).then(() => done(), done);
      },
    }),
  );
  let archive = base,
    digest: string;
  if (!index.parts.length && !previous?.endsWith(indexSuffix)) {
    const data = buffer.subarray(0, used);
    await JSZip.loadAsync(data, { checkCRC32: true });
    digest = await storeBytes(bucket, archive, data, 'application/zip');
  } else {
    if (used) await flush();
    archive = base + indexSuffix;
    digest = await storeBytes(
      bucket,
      archive,
      Buffer.from(JSON.stringify(index)),
      'application/json',
    );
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
  if (row?.archiveDeletedAt) state = 'DIHAPUS';
  else if (row?.archiveDeleteStartedAt) state = 'PENGHAPUSAN';
  else if (busy(row)) state = 'BELUM';
  else if (row?.archive) {
    try {
      const exists = await available(sb.storage.from(bucketName()), row);
      state = !exists
        ? 'HILANG'
        : unsuccessful(row) || !row.digest
          ? 'GAGAL'
          : 'SIAP';
    } catch {
      state = 'TIDAK_TERPERIKSA';
    }
    if (state === 'HILANG' && !row.failed) await markFailed(db, row);
  } else if (unsuccessful(row)) state = 'GAGAL';
  const ready = state === 'SIAP';
  return {
    ...photoFields(row),
    archiveState: state,
    originalCount: row?.pending.length ?? 0,
    archiveDigest: ready || state === 'PENGHAPUSAN' ? row?.digest : null,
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
  if (row?.archiveDeleteStartedAt)
    throw new BadRequestException('Arsip sudah dihapus atau sedang dihapus.');
  if (
    row?.archive &&
    !unsuccessful(row) &&
    !busy(row) &&
    (await available(sb.storage.from(bucketName()), row))
  )
    return 'Arsip sudah tersedia. ZIP tetap satu.';
  return db.$transaction(async (tx) => {
    const current = await lockPhotos(tx, id);
    const activity = await authorize(tx, id, actor);
    if (activity.status !== 'SELESAI')
      throw new BadRequestException('Kegiatan belum selesai.');
    if (current?.archiveDeleteStartedAt || current?.digest !== row?.digest)
      throw new BadRequestException(
        'Arsip berubah. Muat ulang daftar kegiatan.',
      );
    if (busy(current)) return 'Arsip sudah masuk antrean.';
    if (current?.archive && !current.pending.length)
      throw new BadRequestException(
        'Foto satuan sudah dihapus. Pulihkan ZIP dari cadangan.',
      );
    if (!current?.archive && !(await photos(tx, id)).length)
      throw new BadRequestException('Tidak ada foto untuk diarsipkan.');
    const nextAttempt = readyOnce;
    await tx.activityPhotos.upsert({
      where: { activityId: id },
      create: { activityId: id, nextAttempt },
      update: { nextAttempt, failed: false },
    });
    return 'Pengarsipan dijadwalkan. Foto satuan tetap disimpan.';
  });
}

async function verified(bucket: Bucket, row: ActivityPhotos) {
  if (!row.archive || !row.digest || !row.total)
    throw new BadRequestException('Arsip belum tersedia.');
  if (isSplit(row.archive)) {
    const index = await indexOfArchive(bucket, row);
    for (const part of index.parts) {
      const data = await read(bucket, part.key);
      if (data.length !== part.size || hash(data) !== part.sha)
        throw new BadRequestException('Isi ZIP berubah.');
    }
    return index.names;
  }
  const data = await read(bucket, row.archive);
  if (hash(data) !== row.digest)
    throw new BadRequestException('Isi ZIP berubah.');
  const zip = await JSZip.loadAsync(data, { checkCRC32: true });
  if (Object.keys(zip.files).length !== row.total)
    throw new BadRequestException('ZIP tidak lengkap.');
  return Object.keys(zip.files);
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
  if (row?.archiveDeleteStartedAt)
    throw new BadRequestException('Arsip sudah dihapus atau sedang dihapus.');
  if (row?.archive) {
    const exists = await available(bucket, row);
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
        current?.archiveDeleteStartedAt ||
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
    row.archiveDeleteStartedAt ||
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
  let names: string[];
  try {
    names = await verified(bucket, row);
  } catch {
    await markFailed(db, row);
    throw new BadRequestException(
      'ZIP tidak ditemukan atau gagal diverifikasi. Foto tidak dihapus.',
    );
  }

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

// Enumerate only the canonical ZIP and parts belonging to this activity.
// Keep the manifest until all byte ranges have been removed.
async function archiveObjects(bucket: Bucket, id: string, key: string) {
  const dir = 'activities/' + id;
  const base = key
    .replace(/\.parts\.json$/, '')
    .split('/')
    .pop()!;
  if (
    !/^[\w-]+\.zip$/.test(base) ||
    key !== dir + '/' + base + (isSplit(key) ? indexSuffix : '')
  )
    throw new BadRequestException('Lokasi arsip tidak sesuai kegiatan.');
  const files: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await bucket.list(dir, {
      limit: 100,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error || !data)
      throw new BadRequestException('Daftar arsip belum dapat diperiksa.');
    for (const file of data) {
      if (
        file.name === base ||
        file.name === base + indexSuffix ||
        (file.name.startsWith(base + '.part-') &&
          /^\d+$/.test(file.name.slice((base + '.part-').length)))
      )
        files.push(dir + '/' + file.name);
    }
    if (data.length < 100) break;
  }
  return files;
}

export async function deleteArchive(
  db: PrismaClient,
  sb: SupabaseClient,
  id: string,
  actor: string,
  digest: string,
  driveConfirmed: boolean,
) {
  if (driveConfirmed !== true || !digest)
    throw new BadRequestException(
      'Pastikan ZIP sudah diunggah dan dapat dibuka di Drive kantor.',
    );
  const bucket = sb.storage.from(bucketName());
  const before = await authorize(db, id, actor);
  const row = await db.activityPhotos.findUnique({ where: { activityId: id } });
  if (
    before.status !== 'SELESAI' ||
    !row?.archive ||
    row.digest !== digest ||
    row.failed ||
    row.nextAttempt ||
    row.pending.length ||
    row.archiveDeletedAt ||
    !row.total
  )
    throw new BadRequestException(
      'Arsip belum siap dihapus. Periksa foto satuan dan status kegiatan.',
    );
  const key = row.archive;
  const files = await archiveObjects(bucket, id, key);
  if (
    !row.archiveDeleteStartedAt &&
    (!files.includes(key) || !(await available(bucket, row)))
  )
    throw new BadRequestException(
      'Arsip tidak lengkap. Periksa penyimpanan terlebih dahulu.',
    );
  await db.$transaction(async (tx) => {
    const current = await lockPhotos(tx, id);
    const activity = await authorize(tx, id, actor);
    if (
      activity.status !== 'SELESAI' ||
      current?.archive !== key ||
      current.digest !== digest ||
      current.pending.length ||
      current.nextAttempt ||
      current.failed ||
      current.archiveDeletedAt ||
      (await tx.userSample.count({
        where: {
          userProgress: { subSurveyActivityId: id },
          photoPath: { not: null },
        },
      }))
    )
      throw new BadRequestException(
        'Masih ada foto satuan atau status arsip berubah. Muat ulang daftar.',
      );
    if (!current.archiveDeleteStartedAt)
      await tx.activityPhotos.update({
        where: { activityId: id },
        data: { archiveDeleteStartedAt: new Date() },
      });
  });
  const remove = async (paths: string[]) => {
    const { error } = await bucket.remove(paths);
    if (error)
      throw new BadRequestException(
        'Penghapusan belum selesai. Pilih Lanjutkan penghapusan arsip.',
      );
  };
  const ranges = files.filter((k) => k !== key);
  for (let i = 0; i < ranges.length; i += 100)
    await remove(ranges.slice(i, i + 100));
  if (files.includes(key)) await remove([key]);
  if ((await archiveObjects(bucket, id, key)).length)
    throw new BadRequestException(
      'Sebagian berkas masih tersimpan. Lanjutkan penghapusan secara manual.',
    );
  const result = await db.activityPhotos.updateMany({
    where: {
      activityId: id,
      digest,
      archive: key,
      archiveDeletedAt: null,
      pending: { isEmpty: true },
    },
    data: {
      archive: null,
      archiveDeletedAt: new Date(),
      failed: false,
      nextAttempt: null,
    },
  });
  if (!result.count)
    throw new BadRequestException('Status arsip berubah. Muat ulang daftar.');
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
  if (
    !row?.archive ||
    row.archiveDeleteStartedAt ||
    unsuccessful(row) ||
    busy(row)
  )
    throw new BadRequestException('ZIP belum tersedia.');
  if (!(await available(sb.storage.from(bucketName()), row))) {
    await markFailed(db, row);
    throw new BadRequestException(
      'ZIP tidak ditemukan. Periksa status arsip kegiatan.',
    );
  }
  if (isSplit(row.archive)) {
    const bucket = sb.storage.from(bucketName());
    const index = await indexOfArchive(bucket, row);
    const links: { url: string; sha: string; size: number }[] = [];
    for (let i = 0; i < index.parts.length; i += 6) {
      const batch = await Promise.all(
        index.parts.slice(i, i + 6).map(async (part) => {
          const { data, error } = await bucket.createSignedUrl(part.key, 3600);
          if (error || !data)
            throw new BadRequestException('Bagian ZIP tidak dapat diunduh.');
          return { url: data.signedUrl, sha: part.sha, size: part.size };
        }),
      );
      links.push(...batch);
    }
    return JSON.stringify({ filename: 'Foto-' + id + '.zip', parts: links });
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
  const nextAttempt = readyOnce;
  await tx.activityPhotos.upsert({
    where: { activityId: id },
    create: { activityId: id, nextAttempt },
    update: { nextAttempt, failed: false },
  });
}

// A database lease keeps multiple PM2 workers from processing the same ZIP.
export async function processQueue(db: PrismaClient, sb: SupabaseClient) {
  const rows = await db.activityPhotos.findMany({
    where: {
      nextAttempt: readyOnce,
      failed: false,
      activity: { status: 'SELESAI' },
    },
    orderBy: { nextAttempt: 'asc' },
    select: { activityId: true },
    take: 4,
  });
  for (const { activityId } of rows) {
    const lease = new Date(Date.now() + 2 * 60 * 60_000);
    const claim = await db.activityPhotos.updateMany({
      where: { activityId, nextAttempt: readyOnce, failed: false },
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
        data: { failed: true, nextAttempt: null },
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

// Delete only objects belonging to this activity. Retry safely if a prior
// storage request succeeded but the database transaction was rolled back.
export async function purgeActivityPhotos(sb:SupabaseClient, file:{id:string; originals:string[];archive?:string|null;checkArchive:boolean}){
 const {id,originals,archive,checkArchive}=file;
 if(!originals.length&&!checkArchive)return;
 if(!/^[\w-]+$/.test(id)||originals.some(k=>!k.startsWith('samples/'+id+'/')||!/^samples\/[\w-]+\/[\w-]+\/[\w-]+\/[\w-]+\.(jpg|jpeg|png)$/i.test(k)))throw new BadRequestException('Lokasi foto tidak sesuai kegiatan.');
 const bucket=sb.storage.from(bucketName());
 const key=archive||'activities/'+id+'/foto.zip';
 const objects=checkArchive?await archiveObjects(bucket,id,key):[];
 const remove=async(paths:string[])=>{
 for(let i=0;i<paths.length;i+=100){
 const batch=paths.slice(i,i+100);
 const {data,error}=await bucket.remove(batch);
 if(error)throw new Error('Storage gagal');
 const removed=new Set(data?.map(r=>r.name));
 for(const path of batch)if(!removed.has(path)){
 const split=path.lastIndexOf('/');
 const result=await bucket.list(path.slice(0,split),{search:path.slice(split+1),limit:1});
 if(result.error||!result.data||result.data.length)throw new Error('Berkas masih ada');
 }
 }
 };
 try{
 await remove(originals);
 await remove(objects.filter(k=>k!==key));
 if(objects.includes(key))await remove([key]);
 if(checkArchive&&(await archiveObjects(bucket,id,key)).length)throw new Error('Arsip masih ada');
 }catch{throw new BadRequestException('Pembersihan foto atau ZIP terhenti. Sebagian berkas mungkin sudah terhapus. Periksa penyimpanan dan ulangi penghapusan.')}
}
