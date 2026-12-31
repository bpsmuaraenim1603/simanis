import {
  processQueue,
  requestArchive,
  deleteOriginals,
  archiveState,
  queuePhotos,
  archiveActivity,
  downloadActivity,
  enforce,
  photoFields,
  setPolicy,
} from './activity-photos';
import JSZip = require('jszip');

function fixture() {
  const files = new Map<string, Buffer>();
  const samples = ['one', 'two'].map((id) => {
    const photoPath = 'samples/activity/' + id + '/' + id + '/pic.jpg';
    files.set(photoPath, Buffer.from('photo-' + id));
    return {
      id,
      photoPath,
      nus: '1',
      userProgress: { userId: id, blockCount: '1', user: { name: 'Uji' } },
    };
  });
  const bucket = {
    exists: async (key: string) => ({ data: files.has(key) }),
    download: jest.fn(async (key: string) => ({
      data: new Blob([new Uint8Array(files.get(key)!)]),
    })),
    upload: jest.fn(async (key: string, buf: Buffer) => {
      files.set(key, buf);
      return {};
    }),
    remove: jest.fn(async (keys: string[]) => {
      keys.forEach((k) => files.delete(k));
      return {} as any;
    }),
    createSignedUrl: jest.fn(async () => ({ data: { signedUrl: 'signed' } })),
  };
  const sb: any = { storage: { from: () => bucket } };
  let config: any = null;
  const db: any = {
    $queryRaw: jest.fn(),
    $transaction: async (fn: any) => fn(db),
    subSurveyActivity: {
      findUniqueOrThrow: jest.fn(async () => ({
        surveyActivity: { chiefId: 'chief' },
        status: 'SELESAI',
      })),
    },
    userProgress: { count: async () => 0 },
    user: { findUnique: async () => ({ roles: [] }) },
    activityPhotos: {
      findUnique: async () => config,
      upsert: async ({ create, update }: any) =>
        config
          ? Object.assign(config, update)
          : (config = {
              ...create,
              pending: create.pending ?? [],
              failed: false,
            }),
      updateMany: async ({ data }: any) => {
        Object.assign(config, data);
        return { count: 1 };
      },
      update: async ({ data }: any) => Object.assign(config, data),
    },
    userSample: {
      findMany: jest.fn(async () => samples),
      updateMany: jest.fn(async () => ({ count: samples.length })),
    },
  };
  const run = () => archiveActivity(db, sb, 'activity', 'chief');
  return { files, db, sb, bucket, samples, run, config: () => config };
}

test('kegiatan lama opsional, wajib ditolak tanpa foto', () => {
  expect(photoFields().photoPolicy).toBe('OPSIONAL');
  enforce('OPSIONAL', true, false, false, false);
  enforce('WAJIB', true, true, false, false);
  enforce('WAJIB', false, false, false, false);
  expect(() => enforce('WAJIB', true, false, false, false)).toThrow();
});
test('foto tidak diperlukan dan arsip menolak unggahan', () => {
  enforce('TIDAK_PERLU', true, false, false, false);
  expect(() => enforce('TIDAK_PERLU', true, true, true, false)).toThrow();
  expect(() => enforce('OPSIONAL', true, true, true, true)).toThrow();
});
test('hanya pihak berwenang dapat mengubah aturan dan mengambil ZIP', async () => {
  const f = fixture();
  await expect(setPolicy(f.db, 'activity', 'WAJIB', 'other')).rejects.toThrow();
  await expect(
    downloadActivity(f.db, f.sb, 'activity', 'other'),
  ).rejects.toThrow();
  await setPolicy(f.db, 'activity', 'WAJIB', 'chief');
  expect(f.config().policy).toBe('WAJIB');
});
test('kegiatan berjalan tidak diarsipkan', async () => {
  const f = fixture();
  f.db.subSurveyActivity.findUniqueOrThrow.mockResolvedValue({
    surveyActivity: { chiefId: 'chief' },
    status: 'BERJALAN',
  });
  await expect(f.run()).rejects.toThrow();
  expect(f.bucket.remove).not.toHaveBeenCalled();
});
test('dua petugas, NUS sama, satu ZIP lengkap dan dapat diunduh', async () => {
  const f = fixture();
  await f.run();
  expect(f.files.size).toBe(3);
  const zip = await JSZip.loadAsync(f.files.get(f.config().archive)!);
  expect(
    await Promise.all(
      Object.values(zip.files).map((file) => file.async('string')),
    ),
  ).toEqual(['photo-one', 'photo-two']);
  expect(await downloadActivity(f.db, f.sb, 'activity', 'chief')).toBe(
    'signed',
  );
  await f.run();
  expect(f.bucket.upload).toHaveBeenCalledTimes(1);
});
test('arsip rusak tidak menghapus sumber', async () => {
  const f = fixture();
  f.bucket.upload.mockImplementation(async (key) => {
    f.files.set(key, Buffer.from('bad'));
    return {};
  });
  await expect(f.run()).rejects.toThrow();
  expect(f.db.userSample.updateMany).not.toHaveBeenCalled();
  for (const r of f.samples) expect(f.files.has(r.photoPath)).toBe(true);
});
test('foto berubah ketika ZIP sedang dibuat', async () => {
  const f = fixture();
  f.db.userSample.findMany
    .mockResolvedValueOnce(f.samples)
    .mockResolvedValueOnce([]);
  await expect(f.run()).rejects.toThrow();
  for (const r of f.samples) expect(f.files.has(r.photoPath)).toBe(true);
});
test('penghapusan hanya manual, dapat dilanjutkan, ZIP tetap satu', async () => {
  const f = fixture();
  await f.run();
  expect(f.bucket.remove).not.toHaveBeenCalled();
  const remove = () =>
    deleteOriginals(f.db, f.sb, 'activity', 'chief', f.config().digest);
  f.bucket.remove.mockResolvedValueOnce({ error: 'failed' });
  await expect(remove()).rejects.toThrow();
  expect(f.config().pending.length).toBe(2);
  await f.run();
  expect(f.files.size).toBe(3);
  await remove();
  expect(f.files.size).toBe(1);
  expect(f.files.has(f.config().archive)).toBe(true);
  expect(f.config().pending.length).toBe(0);
  await f.run();
  expect(f.bucket.upload).toHaveBeenCalledTimes(1);
});

test('manual dibatasi untuk pengelola kegiatan selesai, antrean tidak ganda', async () => {
  const f = fixture();
  const ask = (who: string) => requestArchive(f.db, f.sb, 'activity', who);
  await expect(ask('other')).rejects.toThrow();
  await expect(ask('chief')).resolves.toMatch(/dijadwalkan/);
  await expect(ask('chief')).resolves.toMatch(/antrean/);
  await f.run();
  await expect(ask('chief')).resolves.toMatch(/sudah tersedia/);
  expect(f.bucket.upload).toHaveBeenCalledTimes(1);
});

test('hapus ditolak sebelum arsip, oleh pengawas, saat digest berubah atau ZIP rusak', async () => {
  const f = fixture();
  const remove = (who = 'chief', digest = f.config()?.digest) =>
    deleteOriginals(f.db, f.sb, 'activity', who, digest);
  await expect(remove()).rejects.toThrow();
  await f.run();
  f.db.userProgress.count = async () => 1;
  await expect(remove('supervisor')).rejects.toThrow();
  await expect(remove('chief', 'lama')).rejects.toThrow();
  f.files.set(f.config().archive, Buffer.from('bad'));
  await expect(remove()).rejects.toThrow();
  expect(f.config().failed).toBe(true);
  expect(f.bucket.remove).not.toHaveBeenCalled();
});

test('ZIP hilang terus ditandai sampai dipulihkan ke lokasi yang sama', async () => {
  const f = fixture();
  const state = () => archiveState(f.db, f.sb, f.config(), true);
  expect((await state()).archiveState).toBe('BELUM');
  await f.run();
  const key = f.config().archive;
  f.files.delete(key);
  expect((await state()).archiveState).toBe('HILANG');
  expect((await state()).photosArchived).toBe(false);
  await expect(
    deleteOriginals(f.db, f.sb, 'activity', 'chief', f.config().digest),
  ).rejects.toThrow();
  expect(f.files.size).toBe(2);
  await requestArchive(f.db, f.sb, 'activity', 'chief');
  await processMock(f);
  expect((await state()).archiveState).toBe('SIAP');
  expect(f.config().archive).toBe(key);
  expect(f.files.size).toBe(3);
});

async function processMock(f: ReturnType<typeof fixture>) {
  f.db.activityPhotos.findMany = async () => [{ activityId: 'activity' }];
  await processQueue(f.db, f.sb);
}

test('pengawas terkait dapat mengunduh, pengawas lain ditolak', async () => {
  const f = fixture();
  await f.run();
  f.db.userProgress.count = async ({ where }: any) =>
    where.subSurveyActivityId === 'activity' &&
    where.OR[0].superVisorId === 'supervisor'
      ? 1
      : 0;
  await expect(
    downloadActivity(f.db, f.sb, 'activity', 'supervisor'),
  ).resolves.toBe('signed');
  await expect(
    downloadActivity(f.db, f.sb, 'activity', 'other'),
  ).rejects.toThrow();
});
test('hanya transisi baru yang mengantrekan ZIP dan pekerja memprosesnya', async () => {
  const f = fixture();
  await queuePhotos(f.db, 'activity', 'SELESAI', 'SELESAI');
  expect(f.config()).toBeNull();
  await queuePhotos(f.db, 'activity', 'SELESAI', 'BERJALAN');
  expect(f.config().nextAttempt).toBeInstanceOf(Date);
  f.db.activityPhotos.findMany = async () => [{ activityId: 'activity' }];

  await processQueue(f.db, f.sb);
  expect(f.files.size).toBe(3);
  expect(f.config().total).toBe(2);
});
test('tanpa foto tidak membuat ZIP kosong', async () => {
  const f = fixture();
  f.db.userSample.findMany.mockResolvedValue([]);
  await f.run();
  expect(f.bucket.upload).not.toHaveBeenCalled();
});
