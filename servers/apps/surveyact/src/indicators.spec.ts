import {
  IndicatorResolver,
  indicatorAccess,
  validateActivityIki,
  activityProgress,
  totals,
} from './indicators';
import { SurveyActivityService } from './surveyacts.service';
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));
const now = new Date('2027-07-01T00:00:00+07:00');
const makeActivity = (targetSample: number, counts: number[], delta = 0) => ({
  id: 'act',
  name: 'Survei',
  targetSample,
  endDate: new Date(now.getTime() + delta),
  UserProgress: counts.map((samples) => ({ _count: { samples } })),
});
function fixture(role = 'Admin', chief = true) {
  const teams = [
    { id: 'a', name: 'A', chief: { name: 'Ketua A' } },
    { id: 'b', name: 'B', chief: { name: 'Ketua B' } },
  ];
  const ctx = { req: { user: { id: 'me' } } };
  const db: any = {
    $transaction: jest.fn((fn: any) =>
      typeof fn === 'function' ? fn(db) : Promise.all(fn),
    ),
    $queryRaw: jest.fn(),
    user: { findUnique: async () => ({ primaryRole: role, roles: [role] }) },
    surveyActivity: {
      findMany: async ({ where }: any) =>
        where.chiefId ? teams.slice(0, chief ? 1 : 0) : teams,
      findUnique: async () => teams[0],
    },
    iku: {
      findUnique: async () => ({
        year: 2027,
        createdBy: 'me',
        items: [{ teamId: 'a' }],
      }),
      create: jest.fn(async ({ data }) => ({ ...data, id: 'iku' })),
      update: jest.fn(),
      delete: jest.fn(),
    },
    iki: {
      findUnique: async () => ({
        teamId: 'a',
        ikuId: 'iku',
        iku: { year: 2027 },
        _count: { links: 2 },
      }),
      create: jest.fn(async () => ({ id: 'iki' })),
      update: jest.fn(),
      delete: jest.fn(),
      count: async () => 1,
    },
    activityIki: { create: jest.fn(), upsert: jest.fn() },
    subSurveyActivity: {
      create: jest.fn(async () => ({ id: 'act' })),
      update: jest.fn(async () => ({ id: 'act' })),
      count: async () => 0,
      findUnique: async () => ({
        surveyActivityId: 'a',
        startDate: now,
        endDate: now,
      }),
    },
  };
  const service = new SurveyActivityService(db, {} as any, {} as any);
  const resolver = new IndicatorResolver(db);
  return { db, ctx, service, resolver, teams };
}
const ik = {
  name: 'IKU',
  code: 'A',
  outcome: 'sasaran',
  objective: 'tujuan',
  year: 2027,
  target: 90,
};
const item = { name: 'IKI', teamId: 'a', ikuId: 'iku' };
test('tanggal dan sampel harus sama-sama memenuhi target positif', () => {
  const outcomes = [
    makeActivity(5, [3, 2]),
    makeActivity(5, [5], 1),
    makeActivity(5, [4], -1),
    makeActivity(0, []),
    makeActivity(3, [4]),
  ].map((a) => activityProgress(a, now));
  expect(outcomes.map((a) => a.complete)).toEqual([
    true,
    false,
    false,
    false,
    true,
  ]);
  expect(totals(outcomes)).toEqual({ total: 5, completed: 2, percent: 40 });
  expect(totals([]).percent).toBeNull();
});
test('IKU menghitung kegiatan lintas IKI, bukan rata-rata persentase tiap tim', async () => {
  const { ctx, teams, db, resolver } = fixture();
  const act = (n: number) => ({
    activity: { ...makeActivity(5, [n]), endDate: new Date(0) },
  });
  db.iku.findMany = jest.fn(async () => [
    {
      ...ik,
      items: teams.map((team, i) => ({
        team,
        teamId: team.id,
        links: i ? [act(0), act(4)] : [act(5)],
      })),
    },
  ]);
  const result = await resolver.annualIndicators(ctx, 2027);
  expect(result.indicators[0]).toMatchObject({
    total: 3,
    completed: 1,
    percent: 33.33,
  });
  const query = db.iku.findMany.mock.calls[0][0];
  expect(query.where).toEqual({ year: 2027 });
  expect(
    query.include.items.include.links.select.activity.select.UserProgress,
  ).toMatchObject({
    where: { progressRole: 'PETUGAS' },
    select: {
      _count: { select: { samples: { where: { cacahStatus: 'Selesai' } } } },
    },
  });
});
test.each(['Admin', 'Superadmin'])(
  '%s dapat mendaftarkan dua indikator dan memvalidasi persentase',
  async (role) => {
    const { ctx, resolver } = fixture(role, false);
    await expect(resolver.saveIku(ctx, ik)).resolves.toBe('iku');
    await expect(resolver.saveIki(ctx, { ...item, teamId: 'b' })).resolves.toBe(
      'iki',
    );
    await expect(resolver.saveIku(ctx, { ...ik, target: 101 })).rejects.toThrow(
      /Target/,
    );
    await expect(
      resolver.saveIku(ctx, { ...ik, outcome: ' ' }),
    ).rejects.toThrow(/Sasaran/);
  },
);
test('ketua mengelola tim sendiri dan tidak mengubah IKU bersama', async () => {
  const { ctx, resolver, db } = fixture('User');
  await expect(resolver.saveIku(ctx, ik)).resolves.toBe('iku');
  await expect(resolver.saveIki(ctx, item)).resolves.toBe('iki');
  await expect(resolver.saveIki(ctx, { ...item, teamId: 'b' })).rejects.toThrow(
    /wewenang/,
  );
  db.iku.findUnique = async () => ({
    year: 2027,
    createdBy: 'me',
    items: [{ teamId: 'b' }],
  });
  await expect(resolver.saveIku(ctx, { ...ik, id: 'iku' })).rejects.toThrow(
    /lintas tim/,
  );
});
test.each(['Keuangan', 'User', 'Supervisor'])(
  'tanpa jabatan ketua tim %s tidak dapat mengubah master',
  async (role) => {
    const { db } = fixture(role, false);
    await expect(indicatorAccess(db, 'me')).rejects.toThrow(/ketua tim/);
  },
);
test('tolak hapus dan pemindahan selama digunakan, izinkan hapus bila bebas', async () => {
  const { db, ctx, resolver, service } = fixture();
  await expect(resolver.deleteIku(ctx, 'iku')).rejects.toThrow(
    /masih memiliki/,
  );
  await expect(resolver.deleteIki(ctx, 'iki')).rejects.toThrow(
    /masih digunakan/,
  );
  await expect(
    resolver.saveIki(ctx, { ...item, id: 'iki', teamId: 'b' }),
  ).rejects.toThrow(/Pindahkan/);
  await expect(service.deleteSurveyActivity({ id: 'a' })).rejects.toThrow(
    /masih memiliki IKI/,
  );
  expect(db.iki.delete).not.toHaveBeenCalled();
  expect(db.iku.delete).not.toHaveBeenCalled();
  db.iki.findUnique = async () => ({ teamId: 'a', _count: { links: 0 } });
  db.iku.findUnique = async () => ({ createdBy: 'me', items: [] });
  await expect(resolver.deleteIki(ctx, 'iki')).resolves.toBe(true);
  await expect(resolver.deleteIku(ctx, 'iku')).resolves.toBe(true);
});
test('hubungan wajib satu IKI sesuai tahun WIB dan tim saat membuat dan mengedit', async () => {
  const { db, service } = fixture();
  await expect(validateActivityIki(db, 'me', 'a', '', now)).rejects.toThrow(
    /Pilih IKI/,
  );
  await expect(validateActivityIki(db, 'me', 'b', 'iki', now)).rejects.toThrow(
    /tim ini/,
  );
  await expect(
    validateActivityIki(db, 'me', 'a', 'iki', new Date('2027-12-31T17:00Z')),
  ).rejects.toThrow(/Tahun/);
  const input: any = {
    ikiId: 'iki',
    name: 'Survei',
    surveyActivityId: 'a',
    startDate: now,
    endDate: now,
  };
  await service.createSubSurveyActivity(input, 'me');
  expect(db.activityIki.create).toHaveBeenCalledWith({
    data: { activityId: 'act', ikiId: 'iki' },
  });
  await service.updateSubSurveyActivity(
    'act',
    { ...input, ikiId: 'new' },
    'me',
  );
  expect(db.activityIki.upsert).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { activityId: 'act' },
      update: { ikiId: 'new' },
    }),
  );
  expect(db.subSurveyActivity.update.mock.calls[0][0].data).not.toHaveProperty(
    'ikiId',
  );
});
