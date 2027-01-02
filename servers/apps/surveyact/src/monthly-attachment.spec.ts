import * as XLSX from 'xlsx';
import JSZip = require('jszip');
import { SurveyActivityService } from './surveyacts.service';
import { SurveyactDocsController } from './surveyact.docs.controller';
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));

function setup() {
  const db: any = {
    user: { findUnique: async () => ({ name: 'Budi & Dedi' }) },
  };
  const service = new SurveyActivityService(db, {} as any, {} as any);
  const mock = service as any;
  mock.upsertMonthlyAdminDocRecap = jest.fn();
  mock.documentNumbers = async (year: number) => (_: string, m: number) => ({
    nomorSPK: 'B-012/SPK/' + m + '/' + year,
    nomorBAST: 'B-009/BAST/' + m + '/' + year,
  });
  const activities = ['Harga & Jasa', 'Pendataan <A>', '=1+2', 'Lewati'].map(
    (activityName, i) => ({
      activityName,
      subSurveyActivityId: 's' + i,
      unitCost: 1000 * (i + 1),
      budgetCode: '001.' + i,
      startDate: i === 2 ? new Date(2027, 11, 29) : new Date(2028, 0, 1),
      endDate: new Date(2028, 0, 10 + i),
      spkEligible: i !== 2,
      bastEligible: i !== 1,
      spkMonth: i === 2 ? 12 : 1,
      spkYear: i === 2 ? 2027 : 2028,
    }),
  );
  mock.getMonthlyStaffDocPreview = async () => activities;
  const input = {
    userId: 'u',
    year: 2028,
    month: 1,
    ppkId: 'ppk',
    ppkName: 'PPK',
    ppkNip: '123',
    spkDocDate: new Date(2028, 0, 1),
    bastDocDate: new Date(2028, 0, 31),
    nomorSPK: '',
    nomorBAST: '',
    rows: activities.map((a, i) => ({
      subSurveyActivityId: a.subSurveyActivityId,
      unitName: 'Blok',
      totalDocs: i + 2,
      includedSPK: i !== 3,
      includedBAST: i !== 3,
    })),
  };
  return { service, input };
}

function sheet(file: { filename: string; base64: string }) {
  expect(file.filename).toMatch(/\.xlsx$/);
  const wb = XLSX.read(Buffer.from(file.base64, 'base64'), { type: 'buffer' });
  expect(wb.SheetNames).toHaveLength(1);
  return wb.Sheets[wb.SheetNames[0]];
}
test('Lampiran memakai nomor Word, pilihan per jenis, volume, kode dan total aktual', async () => {
  const { service, input } = setup();
  const result = await service.generateMonthlyStaffDocs(input);
  const spk = sheet(result.spkExcel!),
    bast = sheet(result.bastExcel!);
  expect(spk.G3.v).toBe(result.nomorSPK);
  expect(bast.E3.v).toBe(result.nomorBAST);
  expect(spk.F2.v).toContain('2028');
  expect(bast.D2.v).toContain('2028');
  expect(spk.A2.v).toBe('Mitra: Budi & Dedi');
  expect(bast.A3.v).toContain('31 Januari 2028');
  expect(spk.B11.v).toBe('Harga & Jasa');
  expect(spk.B12.v).toBe('Pendataan <A>');
  expect(spk.C11.v).toContain('Januari 2028');
  expect([spk.D12.v, spk.E12.v, spk.F12.v, spk.G12.v, spk.H12.v]).toEqual([
    3,
    'Blok',
    2000,
    6000,
    '001.1',
  ]);
  expect(spk.G13).toMatchObject({ v: 8000, f: 'SUM(G11:G12)' });
  expect(spk.A13.v.toLowerCase()).toContain('delapan ribu');
  expect(bast.B12.v).toBe('=1+2');
  expect(bast.B12.f).toBeUndefined();
  expect(bast.C12.v).toBe('12 Januari 2028');
  expect(bast.F12.v).toBe('001.2');
  expect(bast.A13).toBeUndefined();
});
test.each(['SPK', 'BAST'])(
  'Pilihan tunggal %s hanya menyediakan Word dan lampiran terkait',
  async (kind) => {
    const { service, input } = setup();
    input.rows = [
      {
        ...input.rows[0],
        includedSPK: kind === 'SPK',
        includedBAST: kind === 'BAST',
      },
    ];
    const result = await service.generateMonthlyStaffDocs(input);
    if (kind === 'SPK') {
      expect(result.bastExcel).toBeNull();
      expect(sheet(result.spkExcel!).G12.v).toBe(2000);
    } else {
      expect(result.spkExcel).toBeNull();
      expect(sheet(result.bastExcel!).A12).toBeUndefined();
    }
    const res = { setHeader: jest.fn(), send: jest.fn() };
    await new SurveyactDocsController(service).downloadMonthlyStaffZip(
      input,
      res as any,
    );
    const zip = await JSZip.loadAsync(res.send.mock.calls[0][0]);
    expect(Object.keys(zip.files).sort()).toEqual(
      [
        (result.spkWord || result.bastWord)!.filename,
        (result.spkExcel || result.bastExcel)!.filename,
      ].sort(),
    );
  },
);

test('SPK Januari tidak mengambil tanggal Desember dari BAST dan rekap hanya memuat pilihan', async () => {
  const { service, input } = setup();
  const result = await service.generateMonthlyStaffDocs(input);
  const xml = async (file: { base64: string }) => {
    const zip = await JSZip.loadAsync(Buffer.from(file.base64, 'base64'));
    return (await zip.file('word/document.xml')!.async('string')).replace(/<[^>]*>/g, '');
  };
  const spk = await xml(result.spkWord!);
  const bast = await xml(result.bastWord!);
  expect(spk).not.toContain('Desember 2027');
  expect(spk).toContain('1 Januari 2028');
  expect(spk).toContain('11 Januari 2028');
  expect(spk).toContain(result.nomorSPK);
  expect(bast).toContain('B-012/SPK/12/2027');
  expect(bast).toContain('B-012/SPK/1/2028');
  expect(bast).toContain(result.nomorBAST);
  expect((service as any).upsertMonthlyAdminDocRecap).toHaveBeenCalledWith(expect.objectContaining({
    nomorSPK: result.nomorSPK, nomorBAST: result.nomorBAST,
    rows: ['s0','s1','s2'].map(subSurveyActivityId => ({subSurveyActivityId})),
  }));
  expect(result.spkUrl).toMatch(/^data:application.*;base64,/);
});
test('gagal menyimpan rekap tidak mengembalikan hasil sukses', async () => {
  const {service,input}=setup();
  (service as any).upsertMonthlyAdminDocRecap.mockRejectedValueOnce(new Error('rekap gagal'));
  await expect(service.generateMonthlyStaffDocs(input)).rejects.toThrow('rekap gagal');
});
