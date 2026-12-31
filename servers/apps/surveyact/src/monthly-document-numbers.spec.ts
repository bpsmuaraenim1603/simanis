import { SurveyActivityService } from './surveyacts.service';
import { allocate, closedThrough } from './monthly-document-numbers';
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));
function setup() {
  const rows: any[] = [];
  const saved: any[] = [];
  const settings = new Map();
  const db: any = {
    $transaction: (fn: any) => fn(db),
    activityPhotos: { findUnique: async () => null },
    $queryRaw: async () => [],
    systemSetting: {
      findUnique: async ({ where }: any) => settings.get(where.key),
      upsert: async ({ create }: any) => settings.set(create.key, create),
    },
    monthlyAdminDocRecap: { findMany: async () => saved },
    subSurveyActivity: { findUnique: async () => rows[0].subSurveyActivity },
    userProgress: { findMany: async () => rows },
  };
  function add(name: string, spk = 1, bast = spk, id = name) {
    rows.push({
      userId: id,
      user: { name, primaryRole: 'User' },
      docsBill: '500',
      subSurveyActivityId: String(rows.length),
      subSurveyActivity: {
        name: 'Test',
        startDate: new Date(2027, spk - 1, 2),
        endDate: new Date(2027, bast - 1, 25),
        spkHandoverMonth: spk,
        bastHandoverMonth: bast,
      },
    });
  }
  const service = new SurveyActivityService(db, {} as any, {} as any);
  const report = (m?: number) => service.getMitraBulananExport(2027, m);
  return { db, service, add, saved, report, rows, settings };
}
beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date('2027-01-31T16:59:59Z'));
});
afterEach(() => {
  jest.useRealTimers();
});
test('A-Z sampai akhir bulan WIB lalu susulan berurutan dan Februari kembali B-001', async () => {
  const { report, add, service, rows } = setup();
  add('Zaki');
  expect((await report(1))[0].spkCode).toBe('B-001');
  add('Budi');
  add('Budi');
  add('Dina', 2);
  expect((await report(1)).map((r) => r.spkCode)).toEqual([
    'B-001',
    'B-001',
    'B-002',
  ]);
  jest.advanceTimersByTime(1000);
  expect(closedThrough(2027)).toBe(1);
  await report(1);
  add('Andi');
  await report(1);
  add('Aam');
  expect((await report(1)).map((r) => [r.name, r.spkCode, r.bastCode])).toEqual(
    ['Budi', 'Budi', 'Zaki', 'Andi', 'Aam'].map((n, i) => [
      n,
      'B-00' + (i || 1),
      'B-00' + (i || 1),
    ]),
  );
  expect((await report(2))[0].spkCode).toBe('B-001');
  rows.pop();
  add('Adi');
  expect(
    (await service.getMonthlyDocNumberSuggestion('Adi', 1, 2027)).nomorSPK,
  ).toMatch(/^B-005\//);
});
test('snapshot sebelum penambahan tanpa membuka rekap terlebih dahulu', async () => {
  const { db, service, add, report } = setup();
  add('Zaki');
  jest.advanceTimersByTime(1000);
  await service['snapshotBeforeLateEntry'](db, 'jan');
  add('Andi');
  expect((await report(1)).map((r) => r.name)).toEqual(['Zaki', 'Andi']);
});
test('periode SPK dan BAST independen tanpa honor ganda', async () => {
  const { report, add } = setup();
  add('Zaki', 3, 4);
  add('Budi', 4);
  add('Ayu', 2, 4);
  expect((await report(3))[0]).toMatchObject({
    spkCode: 'B-001',
    bastCode: null,
  });
  const april = await report(4);
  expect(april.find((r) => r.name === 'Zaki')).toMatchObject({
    codeOnly: true,
    docsBill: 0,
    spkCode: null,
    bastCode: 'B-003',
  });
  expect(april[0]).toMatchObject({ spkCode: 'B-001', bastCode: 'B-002' });
  expect((await report()).reduce((t, r) => t + r.docsBill, 0)).toBe(1500);
});
test('nomor terbit dipertahankan dan nama sama dibedakan oleh ID', async () => {
  const { report, add, saved } = setup();
  add('Zaki');
  add('Adi', 1, 1, 'b');
  add('Adi', 1, 1, 'a');
  saved.push({ month: 1, userId: 'Zaki', spkNumber: 'B-002/lama' });
  expect((await report(1)).map((r) => [r.userId, r.spkCode])).toEqual([
    ['a', 'B-001'],
    ['Zaki', 'B-002'],
    ['b', 'B-003'],
  ]);
});
test('pergantian tahun dan nomor ganda', () => {
  expect(closedThrough(2027, new Date('2027-12-31T17:00Z'))).toBe(12);
  expect(closedThrough(2028, new Date('2027-12-31T17:00Z'))).toBe(0);
  expect(() => allocate({ '1:a': 1, '1:b': 1 }, [], 1)).toThrow(/ganda/);
});

test('hapus sebelum rekap pertama tidak menggeser nomor', async () => {
  const { db, service, add, report, rows } = setup();
  add('Budi');
  add('Zaki');
  jest.advanceTimersByTime(1000);
  db.userProgress.findUnique = async () => rows[0];
  db.userProgress.delete = async () => rows.shift();
  db.userSample = { findMany: async () => [] };
  (service as any).storage.removeSampleFiles = async () => {};
  await service.deleteUserSurveyProgress({ id: 'p' });
  add('Ayu');
  expect((await report(1)).map((r) => [r.name, r.spkCode])).toEqual([
    ['Zaki', 'B-002'],
    ['Ayu', 'B-003'],
  ]);
});
test('susulan tidak mengisi celah register yang sudah ditutup', () => {
  expect(
    allocate({ '1:b': 8 }, [{ name: 'Adi', userId: 'a', month: 1 }], 1, 1)[
      '1:a'
    ],
  ).toBe(9);
});

test.each([
  {
    date: '2027-02-10',
    issued: false,
    order: ['Abdurrahman', 'Budi', 'Dedi', 'Eka', 'Fajar'],
  },
  {
    date: '2027-02-10',
    issued: true,
    order: ['Budi', 'Abdurrahman', 'Dedi', 'Eka', 'Fajar'],
  },
  {
    date: '2027-03-10',
    issued: false,
    order: ['Budi', 'Dedi', 'Eka', 'Fajar', 'Abdurrahman'],
  },
])(
  'susulan SPK Januari dan BAST Februari pada $date, BAST Budi terbit=$issued',
  async ({ date, issued, order }) => {
    const { db, service, rows, saved, add, report } = setup();
    add('Ahmad');
    add('Budi', 1, 2);
    add('Citra');
    add('Dedi', 1, 2);
    add('Eka', 2);
    add('Fajar', 2);
    add('Zulkifli', 2, 3);

    function checkCodes(
      list: any[],
      field: 'spkCode' | 'bastCode',
      names: string[],
    ) {
      const pairs = list
        .filter((r) => r[field])
        .map((r) => [r[field], r.name])
        .sort();
      expect(pairs).toEqual(names.map((name, i) => ['B-00' + (i + 1), name]));
    }
    const original = ['Ahmad', 'Budi', 'Citra', 'Dedi'];
    checkCodes(await report(1), 'spkCode', original);
    checkCodes(await report(2), 'bastCode', ['Budi', 'Dedi', 'Eka', 'Fajar']);
    if (issued)
      saved.push({ month: 2, userId: 'Budi', bastNumber: 'B-001/terbit' });

    // Lewati pergantian bulan tanpa membuka laporan lagi sebelum penugasan.
    jest.setSystemTime(new Date(date + 'T10:00:00+07:00'));
    const sub = rows[1].subSurveyActivity;
    const user = {
      name: 'Abdurrahman',
      primaryRole: 'User',
      limit_bill: '3405000',
    };
    db.subSurveyActivity.findUnique = async () => sub;
    db.user = { findUnique: async () => user };
    db.notification = { create: async () => ({}) };
    db.userProgress.findMany = async ({ where }: any) =>
      rows.filter((r) => !where.userId || where.userId === r.userId);
    db.userProgress.create = async ({ data }: any) => {
      const row = { id: 'late', ...data, user, subSurveyActivity: sub };
      rows.push(row);
      return row;
    };
    await service.createUserSurveyProgress({
      userId: user.name,
      subSurveyActivityId: rows[1].subSurveyActivityId,
      docsBill: '500',
      blockCount: 'late',
    } as any);

    const jan = await report(1);
    const feb = await report(2);
    const mar = await report(3);
    checkCodes(jan, 'spkCode', [...original, user.name]);
    checkCodes(jan, 'bastCode', ['Ahmad', 'Citra']);
    checkCodes(feb, 'spkCode', ['Eka', 'Fajar', 'Zulkifli']);
    checkCodes(feb, 'bastCode', order);
    checkCodes(mar, 'spkCode', []);
    checkCodes(mar, 'bastCode', ['Zulkifli']);
    expect(
      [jan, feb, mar].map((list) => list.reduce((n, r) => n + r.docsBill, 0)),
    ).toEqual([2500, 1500, 0]);
    expect(feb.find((r) => r.name === user.name)).toMatchObject({
      codeOnly: true,
      docsBill: 0,
      spkCode: null,
    });
    const suggestion = (m: number) =>
      service.getMonthlyDocNumberSuggestion(user.name, m, 2027);
    expect(await suggestion(1)).toMatchObject({
      nomorSPK: expect.stringMatching(/^B-005\//),
      nomorBAST: '',
    });
    expect(await suggestion(2)).toMatchObject({
      nomorSPK: '',
      nomorBAST: expect.stringContaining(
        'B-00' + (order.indexOf(user.name) + 1) + '/',
      ),
    });
    jest.setSystemTime(new Date('2027-04-01T00:00:00+07:00'));
    checkCodes(await report(2), 'bastCode', order);
  },
);
