import { summarizeWork, period, ratio } from './performance-math';
import { SurveyPerformanceResolver, validateReport } from './perf-resolver';
const ctx = { req: { user: { id: 'self' } } };
const user = { id: 'self', name: 'Saya', primaryRole: 'User' };
const supervisor = { id: 'other', name: 'Atasan', primaryRole: 'Supervisor' };
const startDate = new Date('2026-04-01T00:00:00+07:00'),
  endDate = new Date('2026-07-01T00:00:00+07:00');
const assignment = {
  user,
  supervisor,
  totalAssigned: 2,
  progressRole: 'PETUGAS',
};
const a = {
  id: 'survey',
  name: 'Contoh',
  startDate,
  endDate,
  targetSample: 4,
  UserProgress: [
    { id: 'p', ...assignment },
    { id: 'q', ...assignment },
    { id: 's', ...assignment, user: supervisor, progressRole: 'PENGAWAS' },
  ],
};
const f = {
  done: 2,
  approved: 1,
  recorded: 2,
  last: new Date(+startDate + 3600000),
};
const stats = new Map([
  ['p', f],
  ['q', { ...f, last: new Date(+startDate + 7200000) }],
  ['s', f],
]);
test('tanggal awal WIB dan keempat batas triwulan', () => {
  expect(
    [0, 3, 6, 9].map((m) => period(new Date(Date.UTC(2026, m, 1, -7))).quarter),
  ).toEqual([1, 2, 3, 4]);
  expect(period(new Date(+startDate - 1)).quarter).toBe(1);
  expect(period(startDate).quarter).toBe(2);
});
test('gabung blok, hitung sekali dan pisahkan pengawas', () => {
  const x = summarizeWork(a, stats, endDate);
  expect(x).toMatchObject({ done: 4, approved: 2, complete: true });
  expect(x.participants).toHaveLength(2);
  expect(x.participants[0]).toMatchObject({ target: 4, duration: 7200000 });
  expect(x.participants[1]).toMatchObject({
    target: 0,
    checked: 2,
    supervised: 4,
    duration: null,
  });
  expect(summarizeWork(a, stats, startDate).complete).toBe(false);
  expect(
    summarizeWork({ ...a, targetSample: 5 }, stats, endDate).complete,
  ).toBe(false);
});
test('waktu tidak lengkap tidak masuk peringkat tercepat', () => {
  const map = new Map(stats);
  map.set('p', { ...f, recorded: 1 });
  expect(summarizeWork(a, map, endDate).participants[0].duration).toBeNull();
});
const input: any = {
  ikiId: 'iki',
  quarter: 1,
  target: 0,
  actual: 0,
  revision: 0,
  explanation: ' Uji ',
  evidence: 'https://example.org',
  deadline: '2027-02-28',
};
test('target nol, poin, capaian lebih dari 100 dan realisasi kosong', () => {
  expect(ratio(0, 0)).toBeNull();
  expect(ratio(null, 98)).toBeNull();
  expect(ratio(4.86, 4)).toBe(121.5);
  expect(validateReport(input).actual).toBe(0);
  expect(() => validateReport({ ...input, quarter: 5 })).toThrow();
  expect(() =>
    validateReport({ ...input, evidence: 'javascript:alert(0)' }),
  ).toThrow();
  expect(() => validateReport({ ...input, deadline: '2027-02-29' })).toThrow();
});
function mock(role: string) {
  const team = {
    id: 't',
    name: 'Tim',
    chiefId: role === 'Ketua' ? 'self' : 'manager',
    chief: { name: 'Atasan' },
  };
  const item = {
    id: 'iki',
    name: 'Target',
    teamId: 't',
    team,
    links: [{ activity: a }],
    employees: [{ name: 'Pribadi', employee: supervisor, employeeId: 'other' }],
    reports: [{ quarter: 1, details: { explanation: 'Rahasia' } }],
  };
  const db: any = {
    user: {
      findUniqueOrThrow: async () => ({ primaryRole: role, roles: [role] }),
      findUnique: async () => ({ primaryRole: role, roles: [role] }),
    },
    surveyActivity: {
      findMany: async () =>
        ['Superadmin', 'Admin', 'Ketua'].includes(role) ? [team] : [],
    },
    iku: {
      findMany: async () => [{ id: 'i' }],
      findUnique: async () => ({ id: 'i', target: 100, items: [item] }),
    },
    iki: { findUnique: async () => item, findUniqueOrThrow: async () => item },
    employeeIki: {
      create: jest.fn(),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    quarterlyPerformance: {
      create: jest.fn(),
      updateMany: async () => ({ count: 0 }),
    },
    $queryRaw: async () => Array.from(stats, ([id, r]) => ({ id, ...r })),
    $transaction: async (fn: any) => fn(db),
  };
  return { db, r: new SurveyPerformanceResolver(db) };
}
test('mitra tidak menerima peringkat, laporan maupun identitas orang lain', async () => {
  const { r } = mock('User');
  const result = await r.surveyPerformance(ctx, 2026, 'i');
  expect(result).not.toMatch(
    /Atasan|Pribadi|Rahasia|participants|reports|other/,
  );
  expect(JSON.parse(result).personal[0].person.done).toBe(4);
  await expect(
    r.chooseSurveyIki(ctx, 'iki', 'Uji', 'Target', 100, ''),
  ).rejects.toThrow();
});
test('mitra dengan peran tambahan tidak dapat mengisi laporan', async () => {
  const { db, r } = mock('User');
  db.user.findUniqueOrThrow = async () => ({
    primaryRole: 'User',
    roles: ['Admin'],
  });
  await expect(r.saveSurveyQuarter(ctx, input)).rejects.toThrow(/Mitra/);
  expect(db.quarterlyPerformance.create).not.toHaveBeenCalled();
});
test('pegawai hanya membuat IKI sendiri di induk yang valid', async () => {
  const { db, r } = mock('Supervisor');
  await r.chooseSurveyIki(ctx, 'iki', 'Uji', 'Target', 100, '');
  expect(db.employeeIki.create.mock.calls[0][0].data.employeeId).toBe('self');
  await expect(
    r.chooseSurveyIki(ctx, 'iki', 'Uji', 'Target', 100, 'notmine'),
  ).rejects.toThrow();
  db.iki.findUnique = async () => null;
  await expect(
    r.chooseSurveyIki(ctx, 'invalid', 'Uji', 'Target', 100, ''),
  ).rejects.toThrow();
  await expect(r.saveSurveyQuarter(ctx, input)).rejects.toThrow();
});
test('laporan versi lama ditolak, simpan versi baru sesuai izin', async () => {
  const { db, r } = mock('Superadmin');
  await r.saveSurveyQuarter(ctx, input);
  expect(db.quarterlyPerformance.create).toHaveBeenCalledTimes(1);
  await expect(
    r.saveSurveyQuarter(ctx, { ...input, revision: 1 }),
  ).rejects.toThrow(/berubah/);
});

test('ketua tim berwenang dapat melaporkan sasaran dan bukti', async () => {
  const { db, r } = mock('Ketua');
  await expect(r.saveSurveyQuarter(ctx, input)).resolves.toBe(true);
  expect(
    db.quarterlyPerformance.create.mock.calls[0][0].data.details.explanation,
  ).toBe('Uji');
});
test('pegawai pengawas dengan blok bawahan tetap terhubung walau tidak mencacah', async () => {
  const { r } = mock('Supervisor');
  const result = JSON.parse(await r.surveyPerformance(ctx, 2026, 'i'));
  expect(result.items[0].employees[0].ids).toEqual(['survey']);
  expect(result.items[0].acts[0].quarter).toBe(2);
  expect(result.items[0].acts[0].participants[1].checked).toBe(2);
});

test('admin di luar tim hanya bisa membaca laporan', async () => {
  const { db, r } = mock('Admin');
  const board = JSON.parse(await r.surveyPerformance(ctx, 2026, 'i'));
  expect(board.items[0].manage).toBe(false);
  await expect(r.saveSurveyQuarter(ctx, input)).rejects.toThrow(/Ketua Tim/);
  expect(db.quarterlyPerformance.create).not.toHaveBeenCalled();
});
test('izin ketua mengikuti tim yang dipimpin', async () => {
  const { r } = mock('Ketua');
  expect(
    JSON.parse(await r.surveyPerformance(ctx, 2026, 'i')).items[0].manage,
  ).toBe(true);
});
test('mitra tidak menerima peringatan IKI', async () => {
  const { r } = mock('User');
  expect(
    JSON.parse(await r.surveyPerformance(ctx, 2026, 'i')).warnings,
  ).toBeUndefined();
});

test('ekspor tahunan tidak terbuka untuk mitra', async () => {
  const { r } = mock('User');
  await expect(r.surveyPerformance(ctx, 2026, 'annual-export')).rejects.toThrow(
    /Ekspor/,
  );
});
test('tab kegiatan tetap memuat penugasan tanpa penyaring indikator', async () => {
  const { r, db } = mock('Supervisor');
  db.subSurveyActivity = {
    findMany: jest.fn(async () => [
      {
        ...a,
        surveyActivity: { id: 't', name: 'Tim', chief: { name: 'Ketua' } },
      },
    ]),
  };
  const result = JSON.parse(await r.surveyPerformance(ctx, 2026, 'activities'));
  expect(
    db.subSurveyActivity.findMany.mock.calls[0][0].where,
  ).not.toHaveProperty('indicatorLink');
  expect(result.items[0].acts[0].id).toBe('survey');
});
