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
  UserProgress: counts.map((samples) => ({
    userId: 'person',
    progressRole: 'PETUGAS',
    _count: { samples },
  })),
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
    user: {
      findMany: async () => [],
      findUnique: async () => ({ primaryRole: role, roles: [role] }),
    },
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
    activityPhotos: {findUnique: async () => null},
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
        employees: [],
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
    select: {
      userId: true,
      progressRole: true,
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
  await expect(service.deleteSurveyActivity({ id: 'a' }, '', 'me')).rejects.toThrow(
    /dikonfirmasi/,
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

test('Satu kegiatan per pegawai meski beberapa blok, tanpa menggandakan sampel atau memasukkan tim lain', async () => {
  const { db, ctx, teams, resolver } = fixture();
  const person = (id: string, primaryRole = 'Supervisor') => ({
    id,
    name: id,
    employeeId: id,
    employee: { name: id, primaryRole },
  });
  const link = (id: string, n: number, assigned: string[]) => ({
    activity: {
      ...makeActivity(5, [n]),
      id,
      endDate: new Date(0),
      UserProgress: [
        { userId: 'field', progressRole: 'PETUGAS', _count: { samples: n } },
        ...assigned.map((userId) => ({
          userId,
          progressRole: 'PENGAWAS',
          _count: { samples: 9 },
        })),
      ],
    },
  });
  db.iku.findMany = async () => [
    {
      ...ik,
      items: [
        {
          team: teams[0],
          teamId: 'a',
          employees: [
            person('x'),
            person('y'),
            person('z', 'User'),
            person('field'),
          ],
          links: [link('1', 5, ['x', 'x', 'z']), link('2', 4, ['y'])],
        },
        {
          team: teams[1],
          teamId: 'b',
          employees: [],
          links: [link('3', 5, ['x'])],
        },
      ],
    },
  ];
  const [iku] = (await resolver.annualIndicators(ctx, 2027)).indicators;
  expect(iku.percent).toBe(66.67);
  expect(totals(iku.items[0].activities).percent).toBe(50);
  expect(
    iku.items[0].employees.map((e) => totals(e.activities).percent),
  ).toEqual([100, 0, null, 50]);
  expect(iku.items[0].employees[0].activities).toHaveLength(1);
  expect(db.iku.findMany).toBeDefined();
});
test('Data pegawai harus berperan utama Pengawas dan ketua hanya mengelola timnya', async () => {
  const { db, ctx, resolver } = fixture('User');
  const input = { employeeId: 's', name: 'A', ikiId: 'i' };
  db.employeeIki = {
    create: jest.fn(async () => ({ id: 'e' })),
    findUnique: async () => ({ iki: { teamId: 'b', iku: { year: 2027 } } }),
  };
  await expect(resolver.saveEmployeeIki(ctx, input)).rejects.toThrow(/utama/);
  db.user.findUnique = async () => ({ primaryRole: 'Supervisor', roles: [] });
  await expect(resolver.saveEmployeeIki(ctx, input)).resolves.toBe('e');
  await expect(
    resolver.saveEmployeeIki(ctx, { ...input, id: 'e' }),
  ).rejects.toThrow(/wewenang/);
  await expect(resolver.deleteEmployeeIki(ctx, 'e')).rejects.toThrow(
    /wewenang/,
  );
  db.iki.findUnique = async () => ({
    teamId: 'a',
    _count: { employees: 1, links: 0 },
  });
  await expect(resolver.deleteIki(ctx, 'i')).rejects.toThrow(/IKI Pegawai/);
});

describe('Impor indikator', () => {
  const row = {
    row: 4,
    code: 'iku 1',
    target: 80,
    name: 'Survei',
    outcome: 'Sasaran',
    objective: 'Tujuan',
  };
  test('IKU divalidasi sekaligus sebelum disimpan', async () => {
    const { db, ctx, resolver } = fixture();
    db.iku.findMany = async () => [];
    db.iku.createMany = jest.fn(async () => ({ count: 1 }));
    const run = (extra: any[]) =>
      resolver.importIndicators(ctx, 2027, 'IKU', [row, ...extra]);
    await expect(run([{ ...row, row: 5, code: 'IKU 1' }])).rejects.toThrow(
      /baris 5/,
    );
    await expect(
      run([{ ...row, row: 5, code: 'IKU 2', target: 101 }]),
    ).rejects.toThrow(/baris 5/);
    expect(db.iku.createMany).not.toHaveBeenCalled();
    await expect(run([])).resolves.toBe(1);
    expect(db.iku.createMany.mock.calls[0][0].data[0]).toMatchObject({
      year: 2027,
      code: 'IKU 1',
      createdBy: 'me',
    });
    db.iku.findMany = async () => [{ code: 'IKU 1' }];
    await expect(run([])).rejects.toThrow(/terdaftar/);
  });
  test('IKI Ketua Tim menolak IKU tahun lain dan tim tanpa akses', async () => {
    const { db, ctx, resolver } = fixture('User');
    db.iku.findMany = async () => [{ id: 'k' }];
    db.iki.findMany = async () => [];
    db.iki.createMany = jest.fn(async () => ({ count: 1 }));
    const run = (teamId: string, ikuId: string) =>
      resolver.importIndicators(ctx, 2027, 'IKI', [
        { row: 4, name: 'Survei', teamId, ikuId },
      ]);
    await expect(run('b', 'k')).rejects.toThrow(/wewenang/);
    await expect(run('a', 'lain')).rejects.toThrow(/tahun/);
    await expect(run('a', 'k')).resolves.toBe(1);
    expect(db.iki.createMany).toHaveBeenCalledTimes(1);
  });
  test('IKI Pegawai memeriksa induk, peran utama dan duplikat', async () => {
    const { db, ctx, resolver } = fixture();
    db.iki.findMany = async () => [{ id: 'i', ikuId: 'k', employees: [] }];
    db.user.findMany = jest.fn(async () => [{ id: 'p' }]);
    db.employeeIki = { createMany: jest.fn(async () => ({ count: 1 })) };
    const r = {
      row: 4,
      ikiId: 'i',
      ikuId: 'k',
      employeeId: 'p',
      name: 'Survei',
    };
    const run = (rows: (typeof r)[]) =>
      resolver.importIndicators(ctx, 2027, 'IKI Pegawai', rows);
    await expect(run([{ ...r, ikuId: 'x' }])).rejects.toThrow(/cocok/);
    await expect(run([{ ...r, employeeId: 'x' }])).rejects.toThrow(/Pengawas/);
    await expect(run([r, { ...r, row: 5, name: 'lain' }])).rejects.toThrow(
      /ganda/,
    );
    expect(db.employeeIki.createMany).not.toHaveBeenCalled();
    await expect(run([r])).resolves.toBe(1);
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { primaryRole: 'Supervisor' } }),
    );
  });
});
