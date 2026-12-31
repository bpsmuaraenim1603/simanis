import * as XLSX from 'xlsx';
import { SurveyActivityService } from './surveyacts.service';

jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));

function activity(
  id: string,
  start: string,
  end: string,
  spk: number | null,
  bast: number,
) {
  return {
    id,
    name: id,
    startDate: new Date(start + 'T12:00:00'),
    endDate: new Date(end + 'T12:00:00'),
    spkHandoverMonth: spk,
    bastHandoverMonth: bast,
    handoverMonth: null as number | null,
  };
}

// Simulasi Prisma tanpa koneksi database. Snapshot dipulihkan bila transaksi gagal.
function setup() {
  const march = activity('mar', '2026-03-30', '2026-04-28', 3, 4);
  const april = activity('apr', '2026-04-01', '2026-04-30', 4, 4);
  const activities = [march, april];
  const user = { name: 'Mitra', primaryRole: 'User', limit_bill: '3.405.000' };
  const rows: any[] = [];
  const add = (
    id: string,
    subSurveyActivityId: string,
    docsBill: string,
    progressRole = 'PETUGAS',
    userId = 'p',
  ) => {
    rows.push({
      id,
      subSurveyActivityId,
      docsBill,
      userId,
      progressRole,
      blockCount: id,
    });
  };
  const byId = (id: string) => activities.find((a) => a.id === id);
  const db: any = {
    activityPhotos: { findUnique: async () => null },
    $queryRaw: async () => [],
    systemSetting: { findUnique: async () => null, upsert: async () => ({}) },
    monthlyAdminDocRecap: { findMany: async () => [] },
    user: { findUnique: async () => user },
    subSurveyActivity: { findUnique: async ({ where }: any) => byId(where.id) },
    userSample: { findMany: async () => [] },
    notification: { create: async () => ({}) },
    userProgress: {
      findUnique: async ({ where }: any) => rows.find((r) => r.id === where.id),
      findFirst: async ({ where }: any) =>
        rows.find((r) => Object.keys(where).every((k) => r[k] === where[k])),
      update: async ({ where, data }: any) =>
        Object.assign(
          rows.find((r) => r.id === where.id),
          data,
        ),
      create: async ({ data }: any) => {
        const r = { id: 'new' + rows.length, ...data };
        rows.push(r);
        return r;
      },
      findMany: async ({ where }: any) =>
        rows
          .map((r) => ({
            ...r,
            user,
            subSurveyActivity: byId(r.subSurveyActivityId),
          }))
          .filter((r) => {
            const a = r.subSurveyActivity,
              filter = where.subSurveyActivity;
            return (
              (!where.userId || where.userId === r.userId) &&
              !where.id?.notIn.includes(r.id) &&
              where.progressRole.in.includes(r.progressRole) &&
              a.startDate < filter.startDate.lt &&
              a.endDate >= filter.endDate.gte
            );
          }),
    },
    $transaction: async (fn: any) => {
      const backup = rows.map((r) => ({ ...r }));
      try {
        return await fn(db);
      } catch (e) {
        rows.splice(0, rows.length, ...backup);
        throw e;
      }
    },
  };
  const service = new SurveyActivityService(db, {} as any, {} as any);
  const assign = (fee: number, sub = 'apr', sup?: string) =>
    service.createUserSurveyProgress({
      userId: 'p',
      subSurveyActivityId: sub,
      docsBill: String(fee),
      blockCount: 'newblock',
      superVisorId: sup,
      docsBillPengawas: '200000',
    } as any);
  const report = async (year: number, month: number) =>
    (await service.getMitraBulananExport(year, month))
      .filter((r) => r.userId === 'p')
      .reduce((sum, r) => sum + r.docsBill, 0);
  return { add, rows, activities, service, assign, report };
}

describe('Honor mitra per periode SPK', () => {
  test('Maret tidak membebani April, kedua peran dijumlahkan sampai batas tepat', async () => {
    const { add, report, assign } = setup();
    add('1', 'mar', '500.000');
    add('2', 'mar', '450000', 'PENGAWAS');
    add('3', 'apr', '2.000.000');
    add('4', 'apr', '422000', 'PENGAWAS');
    expect(await report(2026, 3)).toBe(950000);
    expect(await report(2026, 4)).toBe(2422000);
    await expect(assign(983001)).rejects.toThrow(/April 2026.*983.000/);
    await assign(983000);
    expect(await report(2026, 4)).toBe(3405000);
  });
  test('SPK Januari melintasi tahun, tidak tercampur Januari sebelumnya', async () => {
    const { add, activities, assign, report } = setup();
    activities.push(
      activity('dec', '2025-12-22', '2026-01-18', 1, 12),
      activity('old', '2025-01-01', '2025-01-20', 1, 1),
    );
    add('1', 'old', '3405000');
    add('2', 'dec', '3400000');
    await expect(assign(5001, 'dec')).rejects.toThrow(/Januari 2026/);
    await assign(5000, 'dec');
    expect(await report(2026, 1)).toBe(3405000);
  });
  test('SPK sebelum tanggal mulai serta fallback data lama dan bulan mulai', async () => {
    const { add, activities, assign, report } = setup();
    activities.push(activity('may', '2026-05-01', '2026-05-20', 4, 5));
    activities[0].spkHandoverMonth = null;
    activities[0].handoverMonth = 4;
    activities[1].spkHandoverMonth = null;
    add('1', 'mar', '1000000');
    add('2', 'apr', '2000000');
    await expect(assign(405001, 'may')).rejects.toThrow(/April 2026/);
    await assign(405000, 'may');
    expect(await report(2026, 4)).toBe(3405000);
  });
  test('pengawas ditolak, tidak meninggalkan data petugas', async () => {
    const { add, rows, assign } = setup();
    add('other', 'apr', '3300000', 'PETUGAS', 's');
    await expect(assign(200000, 'apr', 's')).rejects.toThrow(/April 2026/);
    expect(rows).toHaveLength(1);
  });
  test('edit petugas mengganti nilai, bukan menambah dua kali', async () => {
    const { add, service, report } = setup();
    add('1', 'apr', '3000000');
    await service.updateUserProgress({ id: '1', docsBill: '3405000' } as any);
    expect(await report(2026, 4)).toBe(3405000);
  });
  test('edit pengawas memeriksa honor baru penuh setelah mengecualikan baris lama', async () => {
    const { add, rows, service } = setup();
    add('1', 'apr', '100000');
    rows[0].superVisorId = 's';
    add('2', 'apr', '1000000', 'PENGAWAS', 's');
    rows[1].blockCount = '1';
    add('3', 'apr', '2000000', 'PETUGAS', 's');
    await expect(
      service.updateUserProgress({
        id: '1',
        docsBillPengawas: '1500000',
      } as any),
    ).rejects.toThrow(/April 2026/);
    expect(rows[1].docsBill).toBe('1000000');
  });
  test('impor membaca sisa periode SPK dan menolak kelebihan satu rupiah', async () => {
    const { add, service, report } = setup();
    add('1', 'mar', '950000');
    add('2', 'apr', '2422000');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        [983000, 1].map((fee, i) => ({
          'Nomor Petugas': i + 1,
          'Id Petugas': 'p',
          'Id Kegiatan': 'apr',
          'Honor Petugas': fee,
          'Nama Blok': 'b' + i,
        })),
      ),
      'UPLOAD_PETUGAS',
    );
    const result = await service.bulkImportUserProgressFromFile(
      XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }),
    );
    expect(result.insertedPetugas).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain('April 2026');
    expect(await report(2026, 4)).toBe(3405000);
  });
});
