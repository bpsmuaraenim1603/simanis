import type { Board } from "./page";
import type { Work } from "./ranking";
type Group = { iku: NonNullable<Board["iku"]>; items: Board["items"] };
type CellValue = string | number | null;
export async function exportAnnual({ year, iku: k, items }: Group & { year: number }) {
  const { Workbook } = await import("exceljs");
  const book = new Workbook();
  book.creator = "SIMANIS";
  function sheet(
    title: string,
    head: string[],
    widths: number[],
    percent: number[] = [],
    freeze = 1,
  ) {
    const ws = book.addWorksheet(title, {
      views: [
        { state: "frozen", xSplit: freeze, ySplit: 3, showGridLines: false },
      ],
    });
    ws.columns = widths.map((width) => ({ width }));
    ws.mergeCells(1, 1, 1, Math.min(5, head.length));
    ws.getCell(1, 1).value = title + " • IKU " + k.code + " • " + year;
    ws.getCell(1, 1).font = {
      bold: true,
      size: 14,
      color: { argb: "FF163959" },
    };
    ws.getRow(1).height = 28;
    ws.mergeCells(2, 1, 2, Math.min(6, head.length));
    ws.getCell(2, 1).value = title.startsWith("TW")
      ? "Target dan realisasi PK mengikuti satuan indikator. Kolom kosong berarti data belum tersedia atau akses rincian terbatas."
      : "Progres dihitung dari kegiatan selesai dibagi seluruh kegiatan terkait. Kolom progres kosong jika tidak ada kegiatan.";
    ws.getCell(2, 1).alignment = { wrapText: true, vertical: "middle" };
    ws.getRow(2).height = 32;
    const h = ws.addRow(head);
    h.height = 42;
    h.eachCell((c) => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF116866" },
      };
      c.alignment = {
        horizontal: "center",
        vertical: "middle",
        wrapText: true,
      };
    });
    ws.autoFilter = {
      from: { row: 3, column: 1 },
      to: { row: 3, column: head.length },
    };
    return (values: CellValue[]) => {
      const row = ws.addRow(values);
      let lines = 2;
      row.eachCell({ includeEmpty: true }, (cell, j) => {
        const v = cell.value;
        cell.alignment = { wrapText: true, vertical: "middle" };
        if (typeof v === "string")
          lines = Math.max(
            lines,
            v
              .split("\n")
              .reduce(
                (n, s) =>
                  n + Math.max(1, Math.ceil(s.length / (widths[j - 1] * 0.82))),
                0,
              ),
          );
        if (row.number % 2 === 0)
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FFEEF5FA" },
          };
        if (percent.includes(j)) cell.numFmt = "0.00%";
      });
      row.height = Math.min(400, lines * 16 + 6);
    };
  }
  const metrics = [
    "Kegiatan",
    "Selesai",
    "Progres",
    "TW I",
    "TW II",
    "TW III",
    "TW IV",
  ];
  const size = [14, 14, 15, 14, 14, 14, 14];
  const ratio = (n: number | null, d: number) =>
    n == null || !d ? null : n / d;
  const done = (a: Work[]) => a.filter((w) => w.complete).length;
  const progress = (a: Work[]) => [
    a.length,
    done(a),
    ratio(done(a), a.length),
    ...[1, 2, 3, 4].map((q) => {
      const r = a.filter((w) => w.quarter === q);
      return ratio(done(r), r.length);
    }),
  ];
  const first = sheet(
    "IKU",
    [
      "Kode IKU",
      "Tujuan",
      "Sasaran kegiatan",
      "Indikator kinerja",
      "Target PK",
      "Satuan",
      "Target kegiatan",
      ...metrics,
    ],
    [15, 46, 46, 52, 16, 14, 16, ...size],
    [7, 10, 11, 12, 13, 14],
  );
  const second = sheet(
    "IKI Ketua Tim",
    [
      "Kode IKU",
      "Tim",
      "Ketua Tim",
      "Sasaran",
      "IKI Ketua Tim",
      "Target kegiatan",
      ...metrics,
    ],
    [15, 23, 32, 40, 51, 16, ...size],
    [6, 9, 10, 11, 12, 13],
    2,
  );
  const third = sheet(
    "IKI Pegawai",
    [
      "Kode IKU",
      "Pegawai",
      "Tim",
      "IKI Ketua Tim",
      "Sasaran",
      "IKI Pegawai",
      "Target kegiatan",
      ...metrics,
    ],
    [15, 33, 22, 42, 39, 47, 16, ...size],
    [7, 10, 11, 12, 13, 14],
    2,
  );
  const quarters = ["I", "II", "III", "IV"].map((q) =>
    sheet(
      "TW " + q,
      [
        "Kode IKU",
        "Tujuan / Sasaran",
        "Indikator kinerja",
        "Tim dan Ketua Tim",
        "IKI Ketua Tim",
        "Cara menghitung indikator",
        "Satuan",
        "Target PK " + year,
        "Target TW " + q,
        "Realisasi TW " + q,
        "Capaian terhadap TW",
        "Capaian terhadap PK",
        "Pembahasan / penjelasan",
        "Tautan bukti dukung",
        "Kendala",
        "Solusi",
        "Rencana tindak lanjut",
        "Penanggung jawab",
        "Batas waktu",
        "Bukti tindak lanjut sebelumnya",
        "Laporan atau proksi kegiatan",
        "Kegiatan",
        "Selesai",
        "Progres kegiatan",
      ],
      [
        15, 48, 44, 32, 44, 40, 14, 15, 15, 16, 18, 18, 52, 40, 36, 36, 40, 30,
        20, 36, 40, 14, 14, 16,
      ],
      [11, 12, 24],
    ),
  );
  const activities = sheet(
    "Kegiatan",
    [
      "Kode IKU",
      "Tim",
      "IKI Ketua Tim",
      "Triwulan",
      "Kegiatan",
      "Target sampel",
      "Dicacah",
      "Disetujui",
      "Capaian sampel",
      "Status",
      "Pegawai dengan IKI terkait",
    ],
    [15, 24, 45, 14, 40, 16, 16, 16, 16, 20, 48],
    [9],
  );
  first([
    k.code,
    k.objective,
    k.outcome,
    k.name,
    k.target,
    k.unit,
    k.activityTarget / 100,
    ...progress(items.flatMap((i) => i.acts)),
  ]);
  for (const i of items) {
    second([
      k.code,
      i.team,
      i.chief,
      i.outcome ?? "",
      i.name,
      (i.target ?? 100) / 100,
      ...progress(i.acts),
    ]);
    for (const e of i.employees)
      third([
        k.code,
        e.employee,
        i.team,
        i.name,
        e.outcome ?? "",
        e.name,
        e.target / 100,
        ...progress(i.acts.filter((a) => e.ids.includes(a.id))),
      ]);
    quarters.forEach((row, index) => {
      const q = index + 1,
        r = i.reports.find((x) => x.quarter === q),
        d = r?.details ?? {},
        acts = i.acts.filter((a) => a.quarter === q);
      row([
        k.code,
        k.objective + "\n" + k.outcome,
        k.name,
        i.team + "\n" + i.chief,
        i.name,
        d.formula ?? "",
        k.unit,
        k.target,
        r?.target ?? null,
        r?.actual ?? null,
        ratio(r?.actual ?? null, r?.target ?? 0),
        ratio(r?.actual ?? null, k.target),
        ...[
          "explanation",
          "evidence",
          "issues",
          "solution",
          "followUp",
          "responsible",
          "deadline",
          "previousEvidence",
          "proxy",
        ].map((f) => d[f] ?? ""),
        acts.length,
        done(acts),
        ratio(done(acts), acts.length),
      ]);
    });
    for (const a of i.acts)
      activities([
        k.code,
        i.team,
        i.name,
        a.quarter,
        a.name,
        a.target,
        a.done,
        a.approved,
        ratio(a.done, a.target),
        a.complete ? "Selesai" : "Belum selesai",
        i.employees
          .filter((e) => e.ids.includes(a.id))
          .map((e) => e.employee)
          .join(", "),
      ]);
  }
  return book.xlsx.writeBuffer();
}
