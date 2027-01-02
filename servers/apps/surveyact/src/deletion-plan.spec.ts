import { purgeActivityPhotos } from './activity-photos';
import { SurveyActivityService } from './surveyacts.service';
import { StorageService } from './storage.service';
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));
function fixture() {
  const activity: any = {
    id: 'a',
    surveyActivityId: 't',
    name: 'Contoh',
    status: 'SELESAI',
    photos: null,
    indicatorLink: { ikiId: 'i' },
    UserProgress: [
      {
        id: 'p',
        progressRole: 'PETUGAS',
        userId: 'u',
        superVisorId: 's',
        samples: [{ id: 'sample', photoPath: null }],
      },
    ],
    SuratTugas: [],
    SubmitSPJ: [],
    ContentIssue: [],
    IssueComment: [],
    MonthlyAdminDocRecapItems: [],
  };
  const parent: any = {
    id: 't',
    name: 'Tim',
    indicators: [
      { id: 'i', employees: [{ id: 'e' }], reports: [{ quarter: 1 }] },
    ],
  };
  const del = () => ({ deleteMany: jest.fn().mockResolvedValue({ count: 1 }) });
  const db: any = {
    $transaction: async (fn) => fn(db),
    $queryRaw: jest.fn(),
    user: { findUnique: async () => ({ roles: ['Admin'] }) },
    surveyActivity: {
      ...del(),
      findMany: async () => [parent],
      findUnique: async () => parent,
    },
    subSurveyActivity: { ...del(), findMany: async () => [activity] },
    notification: { ...del(), count: async () => 2 },
    issueComment: del(),
    contentIssue: del(),
    jobLetter: del(),
    submitSPJ: del(),
    userProgress: del(),
    iki: del(),
    employeeIki: del(),
    quarterlyPerformance: del(),
    iku: del(),
  };
  const storage = { removeActivityDocuments: jest.fn() };
  const service = new SurveyActivityService(db, null as any, storage as any);
  (service as any).snapshotBeforeLateEntry = jest.fn();
  return { db, activity, parent, service, storage };
}
test('team: running activity blocks even after preview', async () => {
  const { db, activity, service, storage } = fixture();
  const { revision } = await service.teamDeletionPreview('t', 'me');
  activity.status = 'BERJALAN';
  await expect(
    service.deleteSurveyActivity({ id: 't' }, revision, 'me'),
  ).rejects.toThrow(/berjalan/);
  expect(db.subSurveyActivity.deleteMany).not.toHaveBeenCalled();
  expect(storage.removeActivityDocuments).not.toHaveBeenCalled();
});
test('team: removes finished activities and dependent reports, keeps IKU', async () => {
  const { db, service } = fixture();
  const { revision, rows } = await service.teamDeletionPreview('t', 'me');
  expect(Object.fromEntries(rows.map((r) => [r.label, r.count]))).toMatchObject(
    {
      'Kegiatan selesai': 1,
      'IKI Ketua Tim': 1,
      'IKI Pegawai': 1,
      'Laporan triwulan': 1,
      Petugas: 1,
      Sampel: 1,
    },
  );
  await service.deleteSurveyActivity({ id: 't' }, revision, 'me');
  for (const item of [
    db.quarterlyPerformance,
    db.employeeIki,
    db.iki,
    db.subSurveyActivity,
    db.surveyActivity,
  ])
    expect(item.deleteMany).toHaveBeenCalled();
  expect(db.iku.deleteMany).not.toHaveBeenCalled();
});
test('empty team and changed report', async () => {
  const { db, service, parent } = fixture();
  db.subSurveyActivity.findMany = async () => [];
  const { revision } = await service.teamDeletionPreview('t', 'me');
  parent.indicators = [];
  await expect(
    service.deleteSurveyActivity({ id: 't' }, revision, 'me'),
  ).rejects.toThrow(/berubah/);
  await service.deleteSurveyActivity(
    { id: 't' },
    (await service.teamDeletionPreview('t', 'me')).revision,
    'me',
  );
  expect(db.surveyActivity.deleteMany).toHaveBeenCalledTimes(1);
});
test('photo, retained originals and ZIP do not block. Changed paths invalidate preview', async () => {
  const { activity, service, storage } = fixture();
  activity.photos = {
    pending: ['samples/a/u/s/a.jpg'],
    archive: 'activities/a/foto.zip',
  };
  const { rows, revision, blockers } = await service.activityDeletionPreview(
    'a',
    'me',
  );
  expect(blockers).toEqual([]);
  expect(rows.find((r) => r.label === 'Foto satuan')?.count).toBe(1);
  activity.photos.pending[0] = 'samples/a/u/s/b.jpg';
  await expect(
    service.deleteSubSurveyActivity({ id: 'a' }, 'me', revision),
  ).rejects.toThrow(/berubah/);
  expect(storage.removeActivityDocuments).not.toHaveBeenCalled();
  activity.photos.nextAttempt = new Date(Date.now() + 60000);
  expect(
    (await service.activityDeletionPreview('a', 'me')).blockers,
  ).toHaveLength(1);
});
test('single activity removes related data only, storage failures reported', async () => {
  const { service, db, storage } = fixture();
  const { revision } = await service.activityDeletionPreview('a', 'me');
  storage.removeActivityDocuments.mockRejectedValueOnce(
    new Error('Storage gagal'),
  );
  await expect(
    service.deleteSubSurveyActivity({ id: 'a' }, 'me', revision),
  ).rejects.toThrow(/Storage gagal/);
  await service.deleteSubSurveyActivity({ id: 'a' }, 'me', revision);
  expect(db.notification.deleteMany).toHaveBeenCalled();
  expect(db.iki.deleteMany).not.toHaveBeenCalled();
});
test('purge scoped originals and split archive, including partial retry', async () => {
  const archive = 'activities/a/foto.zip.parts.json';
  const files = new Set([
    'samples/a/u/s/a.jpg',
    archive,
    'activities/a/foto.zip.part-0',
    'activities/a/other.zip',
  ]);
  const remove = jest.fn(async (paths) => ({
    data: paths.map((name) => {
      files.delete(name);
      return { name };
    }),
  }));
  const bucket = {
    remove,
    list: async (dir) => ({
      data: [...files]
        .filter((k) => k.startsWith(dir + '/'))
        .map((k) => ({ name: k.slice(dir.length + 1) })),
    }),
  };
  const sb: any = { storage: { from: () => bucket } };
  const input = {
    id: 'a',
    archive,
    checkArchive: true,
    originals: ['samples/a/u/s/a.jpg'],
  };
  await expect(
    purgeActivityPhotos(sb, {
      ...input,
      originals: ['samples/b/u/s/file.jpg'],
    }),
  ).rejects.toThrow(/Lokasi/);
  expect(remove).not.toHaveBeenCalled();
  await purgeActivityPhotos(sb, input);
  expect([...files]).toEqual(['activities/a/other.zip']);
  await purgeActivityPhotos(sb, input);
});
test('scope validation, partial removal failure and retry', async () => {
  const store = Object.create(StorageService.prototype);
  const remove = jest.fn().mockResolvedValue({ data: [], error: null });
  const list = jest
    .fn()
    .mockResolvedValueOnce({ data: [{}] })
    .mockResolvedValue({ data: [] });
  store.sb = { storage: { from: () => ({ remove, list }) } };
  store.logger = { warn: jest.fn() };
  await expect(
    store.removeActivityDocuments('a', ['jobletter/b/u/file.pdf'], []),
  ).rejects.toThrow(/Lokasi/);
  expect(remove).not.toHaveBeenCalled();
  await expect(
    store.removeActivityDocuments('a', ['jobletter/a/u/file.pdf'], []),
  ).rejects.toThrow(/Storage gagal/);
  await store.removeActivityDocuments('a', ['jobletter/a/u/file.pdf'], []);
  expect(remove).toHaveBeenCalledTimes(2);
});
