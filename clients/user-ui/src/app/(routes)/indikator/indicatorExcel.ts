import type { Workbook, Worksheet, Cell, DataValidation } from "exceljs";
import type { Board } from "@/src/graphql/actions/indicators";

export type Level = "IKU" | "IKI" | "IKI Pegawai";
type Annual = Board["annualIndicators"];
export const title = (level: Level) =>
  level === "IKI" ? "IKI Ketua Tim" : level;
const oldHeaders = (level: Level) =>
  level === "IKU"
    ? [
        "Kode IKU",
        "Target capaian (%)",
        "Tujuan",
        "Sasaran kegiatan",
        "Indikator kinerja",
      ]
    : level === "IKI"
      ? ["Kode IKU", "Tim dan ketua", "IKI Ketua Tim"]
      : ["Kode IKU", "IKI Ketua Tim", "Pegawai", "IKI Pegawai"];
export const headers = (level: Level) => [
  ...oldHeaders(level),
  ...(level === "IKU"
    ? ["Target PK tahunan", "Satuan PK"]
    : ["Sasaran kegiatan", "Target kegiatan selesai (%)"]),
];
const last = 503;
const normalize = (s: string) => s.trim().replace(/\s+/g, " ");
const key = (s: string) => normalize(s).toUpperCase();
function choices(board: Annual) {
  const iku = board.indicators;
  const teams = board.teams.map((t) => ({
    ...t,
    label: t.name + " — " + t.chief,
  }));
  const staff = board.supervisors.map((p) => ({ ...p, label: p.name }));
  // Disambiguate identical names without exporting contact details.
  for (const list of [teams, staff]) {
    const names = list.map((p) => key(p.label));
    list.forEach((p, i) => {
      if (names.indexOf(names[i]) !== names.lastIndexOf(names[i]))
        p.label += " [" + p.id.slice(0, 8) + "]";
    });
  }
  const iki = iku.flatMap((parent) =>
    parent.items
      .filter((i) => i.editable)
      .map((i) => ({
        ...i,
        parent,
        label:
          parent.code +
          " · " +
          i.team +
          " · " +
          (i.name.length > 120 ? i.name.slice(0, 117) + "…" : i.name) +
          " [" +
          i.id.slice(0, 8) +
          "]",
      })),
  );
  return { iku, teams, staff, iki };
}
function sheet(
  book: Workbook,
  name: string,
  cols: string[],
  widths: number[],
  intro: string,
  main = false,
) {
  const color = main ? "FF1D4ED8" : "FF0F766E";
  const ws = book.addWorksheet(name, {
    views: [{ state: "frozen", ySplit: 3, showGridLines: false }],
    properties: { tabColor: { argb: color } },
  });
  ws.columns = widths.map((width) => ({ width }));
  for (const [i, value] of [name, intro].entries()) {
    ws.mergeCells(i + 1, 1, i + 1, cols.length);
    const cell = ws.getCell(i + 1, 1);
    cell.value = value;
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: i ? "FFEFF6FF" : "FF102B49" },
    };
    cell.font = {
      name: "Calibri",
      size: i ? 11 : 15,
      bold: !i,
      color: { argb: i ? "FF1E3A5F" : "FFFFFFFF" },
    };
    cell.alignment = { vertical: "middle", indent: 1, wrapText: true };
    ws.getRow(i + 1).height = i ? 46 : 33;
  }
  ws.getRow(3).values = cols;
  ws.getRow(3).height = 29;
  ws.getRow(3).eachCell((c) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: color } };
    c.alignment = { vertical: "middle", indent: 1, wrapText: true };
  });
  return ws;
}
function styleRow(ws: Worksheet, n: number) {
  const row = ws.getRow(n);
  row.height = 34;
  for (let j = 1; j <= ws.columnCount; j++) {
    const c = row.getCell(j);
    c.numFmt = "@";
    c.alignment = { vertical: "middle", wrapText: true, indent: 1 };
    c.font = { size: 11, color: { argb: "FF15395B" } };
    c.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: n % 2 ? "FFF1F6FB" : "FFFFFFFF" },
    };
    c.border = { bottom: { style: "thin", color: { argb: "FFDCE6F0" } } };
  }
}
export async function makeTemplate(level: Level, year: number, board: Annual) {
  const { Workbook } = await import("exceljs");
  const book = new Workbook();
  const { iku, teams, staff, iki } = choices(board);
  const main = sheet(
    book,
    title(level) + " " + year,
    headers(level),
    level === "IKU"
      ? [21, 22, 40, 42, 52, 24, 18]
      : level === "IKI"
        ? [21, 47, 62, 45, 30]
        : [21, 60, 35, 46, 45, 30],
    "Isi baris 4–503. Semua kolom wajib. " +
      (level === "IKU"
        ? "Target capaian kegiatan 0–100. Target PK bisa lebih dari 100, satuan Persen atau Poin."
        : level === "IKI"
          ? "Pilih kode IKU dan tim dari daftar, lalu isi IKI Ketua Tim."
          : "Pilih kode IKU, IKI Ketua Tim dengan kode yang sama, dan pegawai dari daftar. Isi nama IKI Pegawai.") +
      " Unggahan hanya menambah data baru.",
    true,
  );
  // ExcelJS 4 exposes range validation at runtime but omits it from Worksheet's declarations.
  const { dataValidations } = main as Worksheet & {
    dataValidations: { add(range: string, rule: DataValidation): void };
  };
  for (let n = 4; n <= last; n++) {
    styleRow(main, n);
    main.getCell(n, level === "IKU" ? 6 : headers(level).length).numFmt =
      "General";
    if (level === "IKU") {
      const cell = main.getCell(n, 2);
      cell.numFmt = "General";
    }
  }
  if (level === "IKU")
    dataValidations.add("B4:B" + last, {
      type: "decimal",
      operator: "between",
      formulae: [0, 100],
      allowBlank: true,
      showErrorMessage: true,
      error: "Isi angka 0 sampai 100.",
    });
  if (level === "IKU")
    dataValidations.add("G4:G" + last, {
      type: "list",
      formulae: ['"Persen,Poin"'],
      showErrorMessage: true,
      error: "Pilih Persen atau Poin.",
    });
  function master(
    name: string,
    cols: string[],
    widths: number[],
    rows: (string | number)[][],
    idx: number,
    range: string,
  ) {
    const ws = sheet(
      book,
      name,
      cols,
      widths,
      "Referensi SIMANIS tahun " +
        year +
        ". " +
        (rows.length
          ? "Gunakan pilihan kolom pertama di lembar isian. Jangan ubah master."
          : "Data belum tersedia. Lengkapi di SIMANIS kemudian unduh ulang template."),
    );
    rows.forEach((values, i) => {
      ws.getRow(4 + i).values = values;
      styleRow(ws, 4 + i);
      ws.getRow(4 + i).height = Math.min(
        360,
        Math.max(
          34,
          ...values.map(
            (v, j) => Math.ceil(String(v).length / (widths[j] * 0.85)) * 16 + 8,
          ),
        ),
      );
    });
    if (!rows.length) return;
    ws.autoFilter = {
      from: { row: 3, column: 1 },
      to: { row: 3, column: cols.length },
    };
    book.definedNames.add("'" + name + "'!$A$4:$A$" + (3 + rows.length), range);
    const letter = main.getColumn(idx).letter;
    dataValidations.add(letter + "4:" + letter + last, {
      type: "list",
      allowBlank: true,
      formulae: [range],
      showErrorMessage: true,
      error: "Pilih nilai yang tersedia di " + name + ".",
    });
  }
  if (level !== "IKU")
    master(
      "Master IKU",
      [
        "Kode IKU",
        "Indikator kinerja",
        "Tujuan",
        "Sasaran kegiatan",
        "Target (%)",
        "Target PK",
        "Satuan",
      ],
      [20, 55, 44, 45, 16, 18, 16],
      iku.map((p) => [
        p.code,
        p.name,
        p.objective,
        p.outcome,
        p.target,
        p.pkTarget ?? p.target,
        p.unit ?? "Persen",
      ]),
      1,
      "PilihanIKU",
    );
  if (level === "IKI")
    master(
      "Master Tim",
      ["Tim dan ketua", "Tim", "Ketua Tim"],
      [54, 32, 40],
      teams.map((t) => [t.label, t.name, t.chief]),
      2,
      "PilihanTim",
    );
  if (level === "IKI Pegawai") {
    master(
      "Master IKI Ketua Tim",
      [
        "Pilihan IKI Ketua Tim",
        "Kode IKU",
        "IKI Ketua Tim",
        "Tim",
        "Ketua Tim",
      ],
      [54, 19, 55, 28, 36],
      iki.map((i) => [i.label, i.parent.code, i.name, i.team, i.chief]),
      2,
      "PilihanKetua",
    );
    master(
      "Master Pegawai",
      ["Pegawai", "Kategori utama"],
      [52, 26],
      staff.map((p) => [p.label, "Pegawai Organik"]),
      3,
      "PilihanPegawai",
    );
  }
  return book.xlsx.writeBuffer();
}

function content(c: Cell) {
  const v = c.value;
  if (v === null || v === undefined) return "";
  if (typeof v === "string" || typeof v === "number")
    return normalize(String(v));
  if (typeof v === "object" && "richText" in v)
    return normalize(v.richText.map((x) => x.text).join(""));
  throw Error(
    "Gunakan teks atau angka biasa di " + c.address + ", tanpa rumus.",
  );
}
function target(cell: Cell, value: string) {
  const number = value.replace(/\s*%$/, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(number)) throw Error("Target harus angka 0–100.");
  const result =
    typeof cell.value === "number" && cell.numFmt?.includes("%")
      ? cell.value * 100
      : Number(number);
  if (result > 100) throw Error("Target tidak boleh lebih dari 100%.");
  return Number(result.toFixed(8));
}
export type UploadRow = {
  row: number;
  name: string;
  code?: string;
  target?: number;
  pkTarget?: number;
  unit?: string;
  objective?: string;
  outcome?: string;
  ikuId?: string;
  teamId?: string;
  ikiId?: string;
  employeeId?: string;
};
export type Preview = {
  rows: UploadRow[];
  errors: string[];
  display: { line: number; values: string[] }[];
};
export async function parseTemplate(
  bytes: ArrayBuffer,
  level: Level,
  year: number,
  board: Annual,
): Promise<Preview> {
  const { Workbook } = await import("exceljs");
  const book = new Workbook();
  try {
    await book.xlsx.load(bytes);
  } catch {
    throw Error(
      "File tidak dapat dibaca. Gunakan template .xlsx SIMANIS tanpa kata sandi.",
    );
  }
  const ws = book.getWorksheet(title(level) + " " + year);
  const base = oldHeaders(level);
  const legacy =
    ws &&
    !ws.getCell(3, base.length + 1).text &&
    !ws.getCell(3, base.length + 2).text;
  const cols = legacy ? base : headers(level);
  if (!ws || cols.some((h, i) => ws.getCell(3, i + 1).text !== h))
    throw Error(
      "Template tidak cocok dengan tab atau tahun. Unduh template " +
        title(level) +
        " " +
        year +
        ".",
    );
  const { iku, teams, staff, iki } = choices(board);
  const rows: UploadRow[] = [],
    errors: string[] = [],
    display: Preview["display"] = [];
  const seen = new Map<string, number>();
  function match<T>(
    items: T[],
    label: (t: T) => string,
    value: string,
    field: string,
  ) {
    const found = items.filter((t) => key(label(t)) === key(value));
    if (found.length !== 1)
      throw Error(
        field + " tidak cocok dengan master terbaru. Unduh ulang template.",
      );
    return found[0];
  }
  ws.eachRow((row, n) => {
    if (n < 4) return;
    try {
      if (!row.actualCellCount) return;
      if (n > last) throw Error("Melebihi 500 baris isian. Pisahkan file.");
      row.eachCell((c, j) => {
        if (j > cols.length && content(c))
          throw Error("Ada data di luar kolom template.");
      });
      const v = cols.map((_, i) => content(row.getCell(i + 1)));
      if (v.every((x) => !x)) return;
      display.push({ line: n, values: legacy ? [...v, "—", "—"] : v });
      const empty = v.findIndex((x) => !x);
      if (empty >= 0) throw Error(cols[empty] + " wajib diisi.");
      const name = v[base.length - 1];
      const data: UploadRow = { row: n, name };
      if (!legacy) {
        if (level === "IKU") {
          const u = key(v[6]);
          if (!["PERSEN", "POIN"].includes(u))
            throw Error("Satuan harus Persen atau Poin.");
          data.unit = u === "POIN" ? "Poin" : "Persen";
          const value = v[5].replace(",", ".").replace(/%$/, "");
          if (!/^\d+(\.\d+)?$/.test(value) || !Number.isFinite(Number(value)))
            throw Error("Target PK tidak valid.");
          const source = row.getCell(6);
          data.pkTarget =
            typeof source.value === "number" && source.numFmt?.includes("%")
              ? Number((source.value * 100).toFixed(8))
              : Number(value);
        } else {
          data.outcome = v[base.length];
          if (data.outcome.length > 1500)
            throw Error("Sasaran maksimal 1500 karakter.");
          data.target = target(row.getCell(cols.length), v[cols.length - 1]);
        }
      }
      let identity: string;
      if (level === "IKU") {
        if (v[0].length > 50 || v.slice(2).some((x) => x.length > 1500))
          throw Error(
            "Kode maksimal 50 karakter dan uraian maksimal 1500 karakter.",
          );
        data.code = key(v[0]);
        data.target = target(row.getCell(2), v[1]);
        data.objective = v[2];
        data.outcome = v[3];
        v[1] = data.target + "%";
        identity = data.code;
        if (iku.some((p) => key(p.code) === identity))
          throw Error("Kode IKU sudah terdaftar.");
      } else {
        if (name.length > 500) throw Error("Nama IKI maksimal 500 karakter.");
        const parent = match(iku, (p) => p.code, v[0], "Kode IKU");
        data.ikuId = parent.id;
        if (level === "IKI") {
          data.teamId = match(teams, (t) => t.label, v[1], "Tim dan ketua").id;
          identity = JSON.stringify([parent.id, data.teamId, key(name)]);
          if (
            parent.items.some(
              (i) => i.teamId === data.teamId && key(i.name) === key(name),
            )
          )
            throw Error("IKI Ketua Tim sudah terdaftar.");
        } else {
          // Portable references work before the database assigns an IKI id.
          // Keep ID-bearing labels exact so stale references never silently rebind.
          const leader = v[1].startsWith("@")
            ? match(
                iki.filter((i) => i.parent.id === parent.id),
                (i) => "@" + i.team + " / " + i.name,
                v[1],
                "Tim dan IKI Ketua Tim",
              )
            : match(iki, (i) => i.label, v[1], "IKI Ketua Tim");
          if (leader.parent.id !== parent.id)
            throw Error(
              "IKI Ketua Tim tidak berada di bawah kode IKU tersebut.",
            );
          data.ikiId = leader.id;
          data.employeeId = match(staff, (p) => p.label, v[2], "Pegawai").id;
          identity = JSON.stringify([leader.id, data.employeeId]);
          if (leader.employees.some((e) => e.employeeId === data.employeeId))
            throw Error(
              "Pegawai sudah memiliki IKI untuk IKI Ketua Tim tersebut.",
            );
        }
      }
      if (seen.has(identity))
        throw Error("Duplikat baris " + seen.get(identity) + ".");
      seen.set(identity, n);
      rows.push(data);
    } catch (e) {
      errors.push("Baris " + n + " · " + (e as Error).message);
    }
  });
  if (!rows.length && !errors.length)
    errors.push("Belum ada data. Mulai isi di baris 4.");
  if (new TextEncoder().encode(JSON.stringify(rows)).length > 90000)
    errors.push(
      "Data terlalu panjang untuk satu unggahan. Pisahkan menjadi beberapa file.",
    );
  return { rows, errors, display };
}
