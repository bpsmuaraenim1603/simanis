import { SurveyActivityService } from './surveyacts.service';
import { StorageService } from './storage.service';
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));
function fixture() {
  const activity: any = {
    id: 'a',
    name: 'Satu',
    surveyActivityId: 't',
    photos: null,
    indicatorLink: { ikiId: 'i' },
    UserProgress: [
      { id: '1', userId: 'p', superVisorId: 's', progressRole: 'PETUGAS' },
      { id: '2', userId: 'p', superVisorId: 's', progressRole: 'PETUGAS' },
    ],
    SuratTugas: [
      {
        id: 'j',
        eviLetterPath: 'jobletter/a/u/file.pdf',
        eviFieldUrl: null,
        eviSTUrl: null,
      },
    ],
    SubmitSPJ: [{ id: 's', eviDocumentPath: 'spj/a/u/file.pdf' }],
    ContentIssue: [],
    IssueComment: [],
    MonthlyAdminDocRecapItems: [],
  };
  const db: any = {
    $transaction: async (f) => f(db),
    $queryRaw: jest.fn(),
    user: { findUnique: async () => ({ roles: ['Admin'] }) },
    surveyActivity: {
      findUnique: async () => ({ name: 'Tim', id: 't' }),
      findMany: async () => [{ id: 't' }],
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    iki: { count: async () => 0 },
    subSurveyActivity: {
      count: async () => 0,
      findUnique: async () => activity,
      delete: jest.fn(),
    },
    userSample: { count: async ({ where }) => (where.photoPath ? 0 : 8) },
    notification: { count: async () => 2, deleteMany: jest.fn() },
    issueComment: { deleteMany: jest.fn() },
    contentIssue: { deleteMany: jest.fn() },
    jobLetter: { deleteMany: jest.fn() },
    submitSPJ: { deleteMany: jest.fn() },
    userProgress: { deleteMany: jest.fn() },
  };
  const storage = { removeActivityDocuments: jest.fn() };
  const service = new SurveyActivityService(db, null as any, storage as any);
  (service as any).snapshotBeforeLateEntry = jest.fn();
  return { db, activity, service, storage };
}
test.each([
  [1, 0],
  [0, 1],
  [1, 1],
])('team with %i activities and %i IKI is protected', async (n, k) => {
  const { service, db } = fixture();
  const { revision } = await service.teamDeletionPreview('t');
  db.subSurveyActivity.count = async () => n;
  db.iki.count = async () => k;
  await expect(
    service.deleteSurveyActivity({ id: 't' }, revision),
  ).rejects.toThrow(/masih memiliki/);
  expect(db.surveyActivity.deleteMany).not.toHaveBeenCalled();
});
test('empty team needs current preview and never deletes child activities', async () => {
  const { service, db } = fixture();
  await expect(service.deleteSurveyActivity({ id: 't' })).rejects.toThrow(
    /dikonfirmasi/,
  );
  await service.deleteSurveyActivity(
    { id: 't' },
    (await service.teamDeletionPreview('t')).revision,
  );
  expect(db.surveyActivity.deleteMany).toHaveBeenCalledWith({
    where: {
      id: 't',
      SubSurveyActivity: { none: {} },
      indicators: { none: {} },
    },
  });
  expect(db.subSurveyActivity.delete).not.toHaveBeenCalled();
});
test.each(['photo', 'pending', 'archive', 'queue', 'changed'])(
  'blocks %s before cleanup',
  async (reason) => {
    const { service, activity, db, storage } = fixture();
    const { revision } = await service.activityDeletionPreview('a', 'me');
    if (reason === 'photo') db.userSample.count = async () => 1;
    if (reason === 'pending') activity.photos = { pending: ['x'] };
    if (reason === 'archive') activity.photos = { pending: [], archive: 'x' };
    if (reason === 'queue')
      activity.photos = { pending: [], nextAttempt: new Date() };
    if (reason === 'changed') activity.UserProgress.pop();
    await expect(
      service.deleteSubSurveyActivity({ id: 'a' }, 'me', revision),
    ).rejects.toThrow(/foto|arsip ZIP|antrean|berubah/);
    expect(db.subSurveyActivity.delete).not.toHaveBeenCalled();
    expect(storage.removeActivityDocuments).not.toHaveBeenCalled();
  },
);
test('unique staff, current scope, all document paths and notifications', async () => {
  const { service, db, storage, activity } = fixture();
  activity.photos = {
    pending: [],
    archiveDeletedAt: new Date(),
    archive: null,
  };
  const { revision, rows } = await service.activityDeletionPreview('a', 'me');
  expect(Object.fromEntries(rows.map((r) => [r.label, r.count]))).toMatchObject(
    { Petugas: 1, Pengawas: 1, 'Catatan progres': 2, Sampel: 8, Notifikasi: 2 },
  );
  await service.deleteSubSurveyActivity({ id: 'a' }, 'me', revision);
  expect(storage.removeActivityDocuments).toHaveBeenCalledWith(
    'a',
    ['jobletter/a/u/file.pdf', null, null],
    ['spj/a/u/file.pdf'],
  );
  expect(db.notification.deleteMany).toHaveBeenCalled();
});
test('storage failure rejects transaction', async () => {
  const { service, storage } = fixture();
  const { revision } = await service.activityDeletionPreview('a', 'me');
  storage.removeActivityDocuments.mockRejectedValue(new Error('Storage gagal'));
  await expect(
    service.deleteSubSurveyActivity({ id: 'a' }, 'me', revision),
  ).rejects.toThrow(/Storage gagal/);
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
