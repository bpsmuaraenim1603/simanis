import { useRef, useState } from "react";
import { ClipboardList, FileSpreadsheet } from "lucide-react";
import styles from "@/src/utils/style";
import * as XLSX from "xlsx";
import {
  columns,
  prepare,
  template,
  pasted,
  type Source,
} from "./petugasExcel";
import { toast } from "react-hot-toast";
type Result = {
  insertedPetugas: number;
  insertedPengawas: number;
  errors: { rowIndex: number; message: string }[];
};
export default function AddStaff({
  onMethod,
  source,
  save,
}: {
  onMethod: (manual: boolean) => void;
  source: Source;
  save: (file: File) => Promise<Result>;
}) {
  const [excel, setExcel] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [paste, setPaste] = useState("");
  const [ready, setReady] = useState<ReturnType<typeof prepare>>();
  const [errors, setErrors] = useState<string[]>([]);
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  function clear() {
    setErrors([]);
    setReady(undefined);
    setSummary("");
  }
  function check(workbook: () => XLSX.WorkBook) {
    clear();
    try {
      const result = prepare(workbook(), source);
      setErrors(result.errors);
      if (!result.errors.length) setReady(result);
    } catch (e) {
      setErrors([(e as Error).message]);
    }
  }
  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    try {
      const f = new File(
        [XLSX.write(ready.out, { type: "array", bookType: "xlsx" })],
        "petugas.xlsx",
        {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        },
      );
      const result = await save(f);
      setSummary(
        result.insertedPetugas +
          " penugasan petugas dan " +
          result.insertedPengawas +
          " penugasan pengawas ditambahkan. " +
          result.errors.length +
          " baris ditolak.",
      );
      setErrors(
        result.errors.map(
          (e) =>
            "Baris " +
            (ready.lines[e.rowIndex - 2] ?? e.rowIndex) +
            ": " +
            e.message,
        ),
      );
      setReady(undefined);
      setPaste("");
      if (!result.errors.length)
        toast.success("Penugasan berhasil ditambahkan.");
    } catch (e) {
      setErrors([
        (e as Error).message + " Periksa daftar petugas sebelum mencoba lagi.",
      ]);
      setReady(undefined);
    } finally {
      setBusy(false);
    }
  }
  const secondary = "rounded-lg px-3 py-2 border font-medium";
  const primary =
    "rounded-lg px-4 py-2 bg-blue-600 text-white font-semibold disabled:opacity-50";
  const download = () =>
    XLSX.writeFile(
      template(source),
      "Petugas-" + source.activity.name.replace(/[^\w-]/g, "_") + ".xlsx",
    );
  return (
    <>
      <button
        type="button"
        className={styles.button}
        aria-haspopup="dialog"
        onClick={() => {
          setExcel(false);
          clear();
          modal.current?.showModal();
        }}
      >
        Tambah Petugas
      </button>
      <dialog
        ref={modal}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        className={`m-auto max-h-[90dvh] w-[94vw] ${excel ? "max-w-2xl" : "max-w-md"} overflow-y-auto rounded-xl bg-white text-gray-900 text-sm shadow-xl backdrop:bg-black/50`}
        aria-labelledby="staff-dialog-title"
      >
        <div className="p-4 space-y-3">
          <div className="flex justify-between items-start gap-3">
            <div>
              <h2 id="staff-dialog-title" className="text-lg font-semibold">
                {excel ? "Impor Petugas dari Excel" : "Tambah Petugas"}
              </h2>
              <p className="break-words">{source.activity.name}</p>
            </div>
            <button
              type="button"
              className={secondary}
              disabled={busy}
              onClick={() => modal.current?.close()}
            >
              Tutup
            </button>
          </div>
          {!excel ? (
            <div className="grid gap-3">
              <button
                type="button"
                className="flex gap-3 items-center text-left rounded-xl border p-4 hover:border-orange-500 focus-visible:outline-orange-500"
                onClick={() => {
                  modal.current?.close();
                  onMethod(true);
                }}
              >
                <ClipboardList
                  size={24}
                  className="shrink-0 text-orange-600"
                  aria-hidden="true"
                />
                <span>
                  <strong className="block text-base">Isi Formulir</strong>
                  <span className="text-gray-600">
                    Tambahkan satu penugasan secara manual.
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="flex gap-3 items-center text-left rounded-xl border p-4 hover:border-orange-500 focus-visible:outline-orange-500"
                onClick={() => {
                  onMethod(false);
                  setExcel(true);
                }}
              >
                <FileSpreadsheet
                  size={24}
                  className="shrink-0 text-orange-600"
                  aria-hidden="true"
                />
                <span>
                  <strong className="block text-base">Impor dari Excel</strong>
                  <span className="text-gray-600">
                    Tempel data, unggah file, atau unduh template.
                  </span>
                </span>
              </button>
            </div>
          ) : (
            <>
              <p>
                Tempel satu baris per blok dari Excel, mulai dari kolom Petugas.
                Gunakan nama terdaftar atau email. Biarkan kolom opsional kosong
                tanpa menggeser urutannya.
              </p>
              <ol className="grid grid-cols-2 sm:grid-cols-4 gap-1 text-xs">
                {columns.map((c, i) => (
                  <li key={c} className="rounded bg-gray-100 p-2">
                    {i + 1}. {c}
                  </li>
                ))}
              </ol>
              <textarea
                aria-label="Tempel dari Excel"
                className="w-full border rounded-lg p-2 font-mono whitespace-pre overflow-auto"
                disabled={busy}
                rows={4}
                value={paste}
                placeholder="Tempel dari Excel di sini…"
                onChange={(e) => {
                  clear();
                  setPaste(e.target.value);
                }}
              />
              <div className="flex gap-2 flex-wrap">
                <button
                  type="button"
                  className={primary}
                  disabled={busy || !paste.trim()}
                  onClick={() => check(() => pasted(paste))}
                >
                  Periksa tempelan
                </button>
                <button
                  type="button"
                  className={secondary}
                  disabled={busy}
                  onClick={() => file.current?.click()}
                >
                  Unggah Excel
                </button>
                <button
                  type="button"
                  className={secondary}
                  disabled={busy}
                  onClick={download}
                >
                  Unduh template
                </button>
              </div>
              <input
                type="file"
                className="hidden"
                ref={file}
                accept=".xlsx,.xls"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;

                  clear();
                  setBusy(true);
                  setPaste("");
                  try {
                    const buf = await f.arrayBuffer();
                    check(() => XLSX.read(buf));
                  } catch {
                    setErrors(["File tidak dapat dibaca."]);
                  } finally {
                    setBusy(false);
                  }
                }}
              />
              <p className="text-xs">
                Template memuat daftar pengguna dan wilayah. Rincian sampel
                opsional. Baris data dihitung mulai 2. Format lama diterima
                untuk satu kegiatan yang dipilih.
              </p>
              {summary && (
                <p role="status" className="font-semibold">
                  {summary}
                </p>
              )}
              {!!errors.length && (
                <div
                  role="alert"
                  className="bg-red-50 text-red-900 rounded-lg p-3 break-words"
                >
                  <strong>
                    {summary
                      ? "Perbaiki dan kirim ulang hanya baris yang ditolak."
                      : "Belum disimpan. Perbaiki data berikut."}
                  </strong>
                  <ul className="max-h-48 overflow-auto">
                    {errors.map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                </div>
              )}
              {ready && (
                <>
                  <h3 className="font-bold">
                    Periksa {ready.preview.length} penugasan ·{" "}
                    {source.activity.name}
                  </h3>
                  <ul className="max-h-56 overflow-auto divide-y border rounded-lg">
                    {ready.preview.map((r, i) => (
                      <li className="p-2 break-words" key={i}>
                        {r}
                      </li>
                    ))}
                  </ul>
                  <p>
                    Honor ditampilkan berurutan untuk petugas dan pengawas.
                    Server memeriksa batas honor bulan SPK dan data yang sudah
                    ada per baris. Baris yang lolos akan tersimpan.
                  </p>
                  <button
                    type="button"
                    className={primary}
                    disabled={busy}
                    onClick={submit}
                  >
                    {busy
                      ? "Menyimpan…"
                      : "Simpan " + ready.lines.length + " penugasan"}
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
