import { SurveyActivityService } from './surveyacts.service';
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));

function scenario(
  start: string,
  end: string,
  spk: number,
  bast: number | null,
) {
  const activity = {
    id: 'a',
    name: 'Survei',
    startDate: new Date(start),
    endDate: new Date(end),
    spkHandoverMonth: spk,
    bastHandoverMonth: bast,
    unitWorkPrice: 1000,
  };
  const row = {
    userId: 'u',
    user: { name: 'Mitra', primaryRole: 'User' },
    subSurveyActivityId: 'a',
    subSurveyActivity: activity,
    progressRole: 'PETUGAS',
    _count: { samples: 2 },
  };
  const db: any = {
    user: { findUnique: async () => row.user },
    monthlyAdminDocRecap: {
      findUnique: async () => null,
      findMany: async () => [],
    },
    userProgress: {
      findMany: async ({ where }: any) => {
        const range = where.subSurveyActivity;
        if (
          where.superVisorId ||
          activity.endDate < range.endDate.gte ||
          activity.startDate > (range.startDate.lte ?? range.startDate.lt)
        )
          return [];
        return [row];
      },
    },
    $transaction: (fn: any) => fn(db),
    $queryRaw: async () => [],
    systemSetting: { findUnique: async () => null, upsert: async () => ({}) },
  };
  const service = new SurveyActivityService(db, {} as any, {} as any);
  return {
    preview: (month: number, year = 2027) =>
      service.getMonthlyStaffDocPreview('u', month, year),
    generate: (month: number, year = 2027) =>
      service.generateMonthlyStaffDocsBuffers({
        userId: 'u',
        month,
        year,
        ppkId: 'p',
        ppkName: 'PPK',
        ppkNip: '1',
        // Future document dates must not unlock the requested period.
        spkDocDate: new Date('2030-01-01'),
        bastDocDate: new Date('2030-01-01'),
        rows: [
          {
            subSurveyActivityId: 'a',
            includedSPK: true,
            includedBAST: true,
            totalDocs: 2,
          },
        ],
      }),
  };
}
beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});
test('SPK tepat setelah akhir bulan WIB, BAST mengikuti SPK bila bulan kosong', async () => {
  const { preview, generate } = scenario('2027-01-01', '2027-01-12', 1, null);
  jest.setSystemTime(new Date('2027-01-31T16:59:59.999Z'));
  expect((await preview(1))[0]).toMatchObject({
    spkEligible: false,
    bastEligible: false,
  });
  await expect(generate(1)).rejects.toThrow(/Tidak ada kegiatan/);
  jest.advanceTimersByTime(1);
  expect((await preview(1))[0]).toMatchObject({
    spkEligible: true,
    bastEligible: true,
  });
  const later = await generate(1);
  expect(later.spkBuffer).toBeTruthy();
  expect(later.spkExcel).toBeTruthy();
  expect(later.bastBuffer).toBeTruthy();
  expect(later.bastExcel).toBeTruthy();
});
test('BAST menunggu akhir bulan penyerahan meskipun kegiatan sudah berakhir', async () => {
  const { preview, generate } = scenario('2027-01-03', '2027-01-15', 1, 2);
  jest.setSystemTime(new Date('2027-01-31T23:59:59.999+07:00'));
  expect((await preview(2))[0].eligible).toBe(false);
  await expect(generate(2)).rejects.toThrow(/Tidak ada kegiatan/);
  jest.advanceTimersByTime(1);
  expect((await preview(2))[0].bastEligible).toBe(false);
  jest.setSystemTime(new Date('2027-02-28T23:59:59.999+07:00'));
  await expect(generate(2)).rejects.toThrow(/Tidak ada kegiatan/);
  jest.advanceTimersByTime(1);
  const result = await generate(2);
  expect(result.bastBuffer).toBeTruthy();
  expect(result.spkBuffer).toBeNull();
  expect(result.bastExcel).toBeTruthy();
});
test('SPK bulan lalu boleh dicetak saat kegiatan masih berjalan, BAST menunggu waktu selesai', async () => {
  const { preview, generate } = scenario(
    '2027-01-25',
    '2027-02-15T15:30:00+07:00',
    1,
    2,
  );
  jest.setSystemTime(new Date('2027-02-15T15:29:59.999+07:00'));
  expect((await preview(1))[0].spkEligible).toBe(true);
  expect((await preview(2))[0].bastEligible).toBe(false);
  await expect(generate(2)).rejects.toThrow(/Tidak ada kegiatan/);
  jest.advanceTimersByTime(1);
  expect((await preview(2))[0].bastEligible).toBe(false);
  jest.setSystemTime(new Date('2027-03-01T00:00:00+07:00'));
  expect((await preview(2))[0].bastEligible).toBe(true);
});
test('BAST tetap terkunci setelah bulan berakhir sampai tepat waktu selesai kegiatan', async () => {
  const { preview, generate } = scenario(
    '2027-01-25',
    '2027-03-10T15:30:00+07:00',
    2,
    2,
  );
  jest.setSystemTime(new Date('2027-03-10T15:29:59.999+07:00'));
  expect((await preview(2))[0]).toMatchObject({
    spkEligible: true,
    bastEligible: false,
  });
  const before = await generate(2);
  expect(before.spkBuffer).toBeTruthy();
  expect(before.bastBuffer).toBeNull();
  expect(before.bastExcel).toBeNull();
  jest.advanceTimersByTime(1);
  expect((await preview(2))[0].bastEligible).toBe(true);
  const after = await generate(2);
  expect(after.bastBuffer).toBeTruthy();
  expect(after.bastExcel).toBeTruthy();
});
test('BAST Januari untuk kegiatan selesai Desember tersedia mulai Februari tahun berikutnya', async () => {
  const { preview, generate } = scenario('2027-12-03', '2027-12-15', 12, 1);
  jest.setSystemTime(new Date('2027-12-31T16:59:59.999Z'));
  expect(await preview(1)).toEqual([]);
  expect((await preview(1, 2028))[0].eligible).toBe(false);
  expect((await preview(12))[0].spkEligible).toBe(false);
  jest.advanceTimersByTime(1);
  expect((await preview(12))[0].spkEligible).toBe(true);
  await expect(generate(1, 2028)).rejects.toThrow(/Tidak ada kegiatan/);
  jest.setSystemTime(new Date('2028-02-01T00:00:00+07:00'));
  expect((await generate(1, 2028)).nomorBAST).toContain('/2028');
});
