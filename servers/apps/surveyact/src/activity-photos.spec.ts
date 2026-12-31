import {
  processQueue,
  deleteArchive,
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
    list: async (dir: string, { offset, limit }: any) => ({
      data: [...files.keys()]
        .filter((k) => k.startsWith(dir + '/'))
        .slice(offset, offset + limit)
        .map((k) => ({ name: k.slice(dir.length + 1) })),
    }),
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
      count: async () => 0,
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
  await processMock(f);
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
  f.db.activityPhotos.findMany = async ({ where }: any) =>
    !f.config().failed &&
    f.config().nextAttempt?.getTime() === where.nextAttempt.getTime()
      ? [{ activityId: 'activity' }]
      : [];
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
  f.db.activityPhotos.findMany = async ({ where }: any) =>
    !f.config().failed &&
    f.config().nextAttempt?.getTime() === where.nextAttempt.getTime()
      ? [{ activityId: 'activity' }]
      : [];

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

test('gagal otomatis dan manual sama-sama berhenti sampai pengguna meminta lagi', async () => {
  const f = fixture();
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    f.bucket.upload.mockRejectedValue(new Error('failed'));
    await queuePhotos(f.db, 'activity', 'SELESAI', 'BERJALAN');
    for (let attempts = 1; attempts <= 3; attempts++) {
      if (attempts > 1) await requestArchive(f.db, f.sb, 'activity', 'chief');
      await processMock(f);
      expect(f.config().failed).toBe(true);
      expect(f.config().nextAttempt).toBeNull();
      await processMock(f);
      expect(f.bucket.upload).toHaveBeenCalledTimes(attempts);
      expect(f.files.size).toBe(2);
      expect(f.bucket.remove).not.toHaveBeenCalled();
    }
  } finally {
    log.mockRestore();
  }
});

test('antrean lama gagal dan pekerja kedaluwarsa tidak diulang', async () => {
  const f = fixture();
  for (const failed of [true, false]) {
    await f.db.activityPhotos.upsert({
      create: { nextAttempt: new Date(123), failed },
      update: { nextAttempt: new Date(123), failed },
    });
    await processMock(f);
    expect(photoFields(f.config()).archiveQueued).toBe(false);
    expect(photoFields(f.config()).archiveFailed).toBe(true);
  }
  expect(f.bucket.upload).not.toHaveBeenCalled();
  await requestArchive(f.db, f.sb, 'activity', 'chief');
  await processMock(f);
  expect(f.config().total).toBe(2);
});

test('ZIP besar diunggah bertahap, dapat disambung dan diunduh sebagai satu ZIP', async () => {
  const f = fixture();
  const bytes = require('node:crypto').randomBytes(5 * 1024 * 1024);
  f.files.set(f.samples[0].photoPath, bytes);
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    let fail = true;
    f.bucket.upload.mockImplementation(async (key, b) => {
      if (b.length > 4 * 1024 * 1024) throw Error('limit');
      if (key.endsWith('.part-1') && fail) throw Error('interrupted');
      f.files.set(key, b);
      return {};
    });
    await queuePhotos(f.db, 'activity', 'SELESAI', 'BERJALAN');
    await processMock(f);
    expect(f.config().failed).toBe(true);
    expect(f.config().archive).toBeFalsy();
    fail = false;
    await requestArchive(f.db, f.sb, 'activity', 'chief');
    await processMock(f);
    expect(f.config().failed).toBe(false);
    expect(
      f.bucket.upload.mock.calls.filter(([k]) => k.endsWith('.part-0')),
    ).toHaveLength(1);
    (f.bucket.createSignedUrl as any).mockImplementation(
      async (key: string) => ({ data: { signedUrl: key } }),
    );
    const payload = JSON.parse(
      await downloadActivity(f.db, f.sb, 'activity', 'chief'),
    );
    expect(payload.parts.length).toBe(2);
    const zip = await JSZip.loadAsync(
      Buffer.concat(payload.parts.map((p: any) => f.files.get(p.url)!)),
      { checkCRC32: true },
    );
    const entries = Object.values(zip.files);
    expect(entries.length).toBe(2);
    expect((await entries[0].async('nodebuffer')).equals(bytes)).toBe(true);
    expect(await entries[1].async('string')).toBe('photo-two');
    expect(f.bucket.remove).not.toHaveBeenCalled();
    f.files.delete(payload.parts[1].url);
    expect(
      (await archiveState(f.db, f.sb, f.config(), true)).archiveState,
    ).toBe('HILANG');
    await expect(
      deleteOriginals(f.db, f.sb, 'activity', 'chief', f.config().digest),
    ).rejects.toThrow();
    expect(f.bucket.remove).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
}, 30000);

test('hapus arsip mensyaratkan foto satuan habis, konfirmasi Drive, hak akses dan versi yang tepat', async () => {
  const f = fixture();
  await f.run();
  const row = f.config(),
    digest = row.digest;
  const remove = (actor = 'chief', confirmed = true, d = digest) =>
    deleteArchive(f.db, f.sb, 'activity', actor, d, confirmed);
  await expect(remove()).rejects.toThrow();
  await deleteOriginals(f.db, f.sb, 'activity', 'chief', digest);
  f.db.userProgress.count = async () => 1;
  await expect(remove('pengawas')).rejects.toThrow();
  await expect(remove('chief', false)).rejects.toThrow();
  await expect(remove('chief', true, 'stale')).rejects.toThrow();
  f.db.userSample.count = async () => 1;
  await expect(remove()).rejects.toThrow();
  expect(f.files.size).toBe(1);
  f.db.userSample.count = async () => 0;
  await remove();
  expect(f.files.size).toBe(0);
  expect((await archiveState(f.db, f.sb, row, false)).archiveState).toBe(
    'DIHAPUS',
  );
  expect(row.archiveDeletedAt).toBeInstanceOf(Date);
  expect(row.total).toBe(2);
  await expect(
    requestArchive(f.db, f.sb, 'activity', 'chief'),
  ).rejects.toThrow();
  await expect(
    downloadActivity(f.db, f.sb, 'activity', 'chief'),
  ).rejects.toThrow();
});

test('hapus arsip besar dapat dilanjutkan setelah terputus dan tidak menyentuh kegiatan lain', async () => {
  const f = fixture();
  f.files.set(
    f.samples[0].photoPath,
    require('crypto').randomBytes(5 * 1024 * 1024),
  );
  await f.run();
  const row = f.config();
  await deleteOriginals(f.db, f.sb, 'activity', 'chief', row.digest);
  f.files.set('activities/other/foto.zip', Buffer.from('other'));
  f.files.set('activities/activity/catatan.txt', Buffer.from('keep'));
  const remove = () =>
    deleteArchive(f.db, f.sb, 'activity', 'chief', row.digest, true);
  f.bucket.remove
    .mockImplementationOnce(async (keys) => {
      for (const k of keys) f.files.delete(k);
      return {};
    })
    .mockResolvedValueOnce({ error: 'timeout' });
  await expect(remove()).rejects.toThrow();
  expect((await archiveState(f.db, f.sb, row, false)).archiveState).toBe(
    'PENGHAPUSAN',
  );
  await remove();
  expect([...f.files.keys()]).toEqual([
    'activities/other/foto.zip',
    'activities/activity/catatan.txt',
  ]);
  expect(row.archive).toBeNull();
}, 30000);

test('arsip hilang tidak diklasifikasikan sebagai penghapusan manual', async () => {
  const f = fixture();
  await f.run();
  const row = f.config();
  await deleteOriginals(f.db, f.sb, 'activity', 'chief', row.digest);
  f.files.delete(row.archive);
  await expect(
    deleteArchive(f.db, f.sb, 'activity', 'chief', row.digest, true),
  ).rejects.toThrow();
  expect((await archiveState(f.db, f.sb, row, false)).archiveState).toBe(
    'HILANG',
  );
});
