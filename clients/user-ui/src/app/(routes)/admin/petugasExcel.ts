import * as XLSX from "xlsx";
type Named = { id: string; name: string };
export type Source = {
  activity: Named;
  users: (Named & { email: string })[];
  districts: Named[];
  villages: (Named & { districtId: string })[];
};
export const columns = [
  "Petugas",
  "Pengawas",
  "Kecamatan",
  "Desa",
  "Nama Blok",
  "Jumlah Sampel",
  "Honor Petugas",
  "Honor Pengawas",
];
const clean = (v: unknown) => String(v ?? "").trim();
const norm = (v: unknown) => clean(v).replace(/\s+/g, " ").toLowerCase();
function append(
  book: XLSX.WorkBook,
  name: string,
  rows: (string | number)[][],
) {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["!cols"] = rows[0].map((_, i) => ({ wch: i < 4 ? 32 : 20 }));
  XLSX.utils.book_append_sheet(book, sheet, name);
}
export function template({ activity, users, districts, villages }: Source) {
  const book = XLSX.utils.book_new();
  append(book, "PETUGAS", [columns]);
  append(book, "PANDUAN", [
    ["Kegiatan", activity.name],
    [
      "Satu baris",
      "Satu penugasan petugas per blok. Nama atau email petugas wajib.",
    ],
    ["Nama sama", "Gunakan email dari PENGGUNA. Pengawas boleh kosong."],
    [
      "Wilayah",
      "Boleh kosong. Untuk desa bernama sama, isi juga kecamatannya.",
    ],
    ["Nama Blok", "Format teks untuk mempertahankan nol di depan."],
    [
      "Jumlah Sampel",
      "Angka bulat. Kosong berarti 0. Nomor sampel dibuat otomatis.",
    ],
    [
      "Honor",
      "Rupiah per blok. Kosong berarti 0. Honor pengawas dihitung sekali per pengawas dan blok.",
    ],
    [
      "Sampel rinci",
      "Opsional. Isi SAMPEL dengan nomor baris Excel di PETUGAS, mulai 2.",
    ],
  ]);
  book.Sheets.PANDUAN["!cols"] = [{ wch: 22 }, { wch: 110 }];
  append(book, "PENGGUNA", [
    ["Nama", "Email"],
    ...users.map((u) => [u.name, u.email]),
  ]);
  const names = new Map(districts.map((d) => [d.id, d.name]));
  append(book, "WILAYAH", [
    ["Kecamatan", "Desa"],
    ...villages.map((v) => [names.get(v.districtId) ?? "", v.name]),
  ]);
  append(book, "SAMPEL", [["Baris Petugas", "NUS", "Identitas Sampel"]]);
  append(book, "INFO", [["Kegiatan", activity.id]]);
  book.Workbook = {
    Sheets: book.SheetNames.map((name) => ({
      name,
      Hidden: name === "INFO" ? 1 : 0,
    })),
  };
  return book;
}
function resolve<T extends Named>(
  items: T[],
  value: string,
  label: string,
  byId = false,
) {
  if (!value) return;
  const hits = items.filter((x) =>
    byId
      ? x.id === value
      : norm(x.name) === norm(value) ||
        ("email" in x && norm(x.email) === norm(value)),
  );
  if (hits.length !== 1)
    throw Error(
      label +
        " “" +
        value +
        "” " +
        (hits.length
          ? "tidak unik. Gunakan email atau lengkapi kecamatan."
          : "tidak ditemukan."),
    );
  return hits[0];
}
function number(v: unknown, label: string, money = false) {
  let x = clean(v);
  if (money)
    x = x
      .replace(/^Rp\.?\s*/i, "")
      .replace(/^\d{1,3}(?:\.\d{3})+$/, (m) => m.replaceAll(".", ""));
  if (!/^\d*$/.test(x) || !Number.isSafeInteger(Number(x)))
    throw Error(label + " harus berupa bilangan bulat positif atau 0.");
  return Number(x);
}
export function prepare(
  book: XLSX.WorkBook,
  { activity, users, districts, villages }: Source,
) {
  const legacy = !!book.Sheets.UPLOAD_PETUGAS;
  const sheet =
    book.Sheets.UPLOAD_PETUGAS ??
    book.Sheets.PETUGAS ??
    book.Sheets[book.SheetNames[0]];
  if (!sheet || !sheet["!ref"]) throw Error("Lembar petugas kosong.");
  if (book.Sheets.INFO?.B1?.v && book.Sheets.INFO.B1.v !== activity.id)
    throw Error(
      "Template berasal dari kegiatan lain. Pilih kegiatan yang sesuai.",
    );
  const read = (s: XLSX.WorkSheet) =>
    XLSX.utils.sheet_to_json<Record<string, unknown>>(s, {
      defval: "",
      raw: true,
    });
  const header =
    XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 })[0] ?? [];
  if (
    !(legacy ? ["Id Petugas", "Id Kegiatan"] : columns).every((k) =>
      header.includes(k),
    ) ||
    new Set(header).size !== header.length
  )
    throw Error("Judul kolom tidak sesuai template atau berulang.");
  for (const entry of Object.values(sheet))
    if (entry?.f && entry.v == null)
      throw Error("Formula belum memiliki nilai. Tempel sebagai nilai.");
  const people = read(sheet),
    details = book.Sheets.UPLOAD_SAMPEL ?? book.Sheets.SAMPEL;
  const samples = details ? read(details) : [];
  const errors: string[] = [],
    seen = new Set<string>(),
    numbers = new Set<string>(),
    sup = new Map<string, string>();
  const rows: Record<string, string | number>[] = [];
  const preview: string[] = [];
  const lines: number[] = [];
  const counts = new Map<string, number>();
  const sampleKeys = new Set<string>();
  const line = (r: Record<string, unknown>) => Number(r.__rowNum__) + 1;
  const normalizedSamples = samples.map((r) => {
    const n = clean(r[legacy ? "Nomor Petugas" : "Baris Petugas"]);
    const nus = clean(r.NUS),
      key = JSON.stringify([n, nus]);
    if (!n || !nus || sampleKeys.has(key))
      errors.push(
        "Sampel baris " +
          line(r) +
          ": cek nomor petugas dan NUS yang kosong atau berulang.",
      );
    sampleKeys.add(key);
    counts.set(n, (counts.get(n) ?? 0) + 1);
    return { ...r, "Nomor Petugas": n };
  });
  for (const r of people) {
    const i = line(r);
    try {
      const value = (key: string) => clean(r[(legacy ? "Id " : "") + key]);
      if (legacy && value("Kegiatan") !== activity.id)
        throw Error("ID kegiatan berbeda dari pilihan di layar.");
      const n = legacy ? clean(r["Nomor Petugas"]) : String(i);
      if (!n || numbers.has(n)) throw Error("Nomor Petugas kosong atau ganda.");
      numbers.add(n);
      const p = resolve(users, value("Petugas"), "Petugas", legacy),
        s = resolve(users, value("Pengawas"), "Pengawas", legacy);
      if (!p) throw Error("Petugas wajib diisi. Gunakan judul kolom template.");
      if (p.id === s?.id) throw Error("Petugas dan pengawas harus berbeda.");
      let d = resolve(districts, value("Kecamatan"), "Kecamatan", legacy);
      const v = resolve(
        d ? villages.filter((x) => x.districtId === d?.id) : villages,
        value("Desa"),
        "Desa",
        legacy,
      );
      if (v && !d) d = districts.find((x) => x.id === v.districtId);
      const block = clean(r["Nama Blok"]),
        key = JSON.stringify([p.id, norm(block)]);
      if (seen.has(key)) throw Error("Petugas dan blok berulang.");
      seen.add(key);
      const count = counts.get(n) ?? 0,
        amount = number(r["Jumlah Sampel"], "Jumlah sampel");
      if (count && clean(r["Jumlah Sampel"]) && count !== amount)
        throw Error("Jumlah sampel berbeda dari rincian sampel.");
      const hp = number(r["Honor Petugas"], "Honor petugas", true),
        hs = number(r["Honor Pengawas"], "Honor pengawas", true);
      if (!s && hs) throw Error("Honor pengawas terisi tanpa pengawas.");
      if (s) {
        const k = JSON.stringify([s.id, norm(block)]),
          info = JSON.stringify([hs, d?.id, v?.id]);
        if (sup.has(k) && sup.get(k) !== info)
          throw Error(
            "Wilayah atau honor berbeda untuk pengawas dan blok yang sama.",
          );
        sup.set(k, info);
      }
      rows.push({
        "Nomor Petugas": n,
        "Id Kegiatan": activity.id,
        "Id Petugas": p.id,
        "Id Pengawas": s?.id ?? "",
        "Id Kecamatan": d?.id ?? "",
        "Id Desa": v?.id ?? "",
        "Nama Blok": block,
        "Jumlah Sampel": count || amount,
        "Honor Petugas": hp,
        "Honor Pengawas": hs,
      });
      lines.push(i);
      preview.push(
        [
          i + ". " + p.name + " (" + p.email + ")",
          s ? "Pengawas " + s.name : "Tanpa pengawas",
          d?.name,
          v?.name,
          block && "Blok " + block,
          (count || amount) + " sampel",
          "Honor Rp" +
            hp.toLocaleString("id-ID") +
            " / Rp" +
            hs.toLocaleString("id-ID"),
        ]
          .filter(Boolean)
          .join(" · "),
      );
    } catch (e) {
      errors.push("Baris " + i + ": " + (e as Error).message);
    }
  }
  for (const n of counts.keys())
    if (!numbers.has(n))
      errors.push("Sampel mengacu ke petugas yang tidak ditemukan: " + n);
  if (!people.length) errors.push("Belum ada baris petugas.");
  const out = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    out,
    XLSX.utils.json_to_sheet(rows),
    "UPLOAD_PETUGAS",
  );
  if (samples.length)
    XLSX.utils.book_append_sheet(
      out,
      XLSX.utils.json_to_sheet(normalizedSamples),
      "UPLOAD_SAMPEL",
    );
  return { out, errors, preview, lines };
}

export function pasted(text: string) {
  const data = text
    .replace(/\r/g, "")
    .replace(/\n+$/, "")
    .split("\n")
    .map((r) => r.split("\t"));
  if (norm(data[0][0]) === "petugas") {
    if (
      data[0].length !== columns.length ||
      columns.some((c, i) => norm(c) !== norm(data[0][i]))
    )
      throw Error("Urutan judul kolom tidak sesuai contoh.");
    data.shift();
  }
  if (data.some((r) => r.length > columns.length))
    throw Error("Terlalu banyak kolom. Gunakan delapan kolom sesuai urutan.");
  const book = XLSX.utils.book_new();
  append(book, "PETUGAS", [columns, ...data]);
  return book;
}
