"use client";
import { useRef, useState } from "react";
import { useMutation } from "@apollo/client";
import { Download, Upload, X } from "lucide-react";
import toast from "react-hot-toast";
import { IMPORT_INDICATORS, type Board } from "@/src/graphql/actions/indicators";
import {
  makeTemplate,
  parseTemplate,
  headers,
  title,
  type Preview,
  type Level,
} from "./indicatorExcel";

type Props = {
  level: Level;
  year: number;
  disabled: boolean;
  canUpload: boolean;
  refresh: () => Promise<Board["annualIndicators"]>;
  onSaved: () => void;
};
const button =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-50";
export default function IndicatorUpload({
  level,
  year,
  disabled,
  canUpload,
  refresh,
  onSaved,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState("");
  const [importRows] = useMutation(IMPORT_INDICATORS);
  const label = title(level);
  async function download() {
    setBusy("download");
    try {
      const buffer = await makeTemplate(level, year, await refresh());
      const url = URL.createObjectURL(
        new Blob([buffer], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "SIMANIS - " + label + " " + year + ".xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function open(file: File) {
    if (!/\.xlsx$/i.test(file.name) || file.size > 5 * 1024 * 1024) {
      toast.error("Pilih file .xlsx maksimal 5 MB.");
      return;
    }
    setBusy("read");
    try {
      setPreview(await parseTemplate(await file.arrayBuffer(), level, year, await refresh()));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function save() {
    if (!preview || preview.errors.length || !preview.rows.length || busy) return;
    setBusy("save");
    try {
      const result = await importRows({ variables: { year, kind: level, rows: preview.rows } });
      setPreview(null);
      onSaved();
      toast.success(result.data.importIndicators + " " + label + " tersimpan.");
      try {
        await refresh();
      } catch {
        toast.error("Data tersimpan. Muat ulang untuk memperbarui tabel.");
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  return (
    <>
      <button type="button" className={button} disabled={disabled || !!busy} onClick={download}>
        <Download size={16} />
        {busy === "download" ? "Menyiapkan…" : "Unduh template"}
      </button>
      <input
        ref={input}
        type="file"
        accept=".xlsx"
        hidden
        aria-label={"File " + label}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void open(file);
        }}
      />
      <button
        type="button"
        className={button}
        disabled={disabled || !canUpload || !!busy}
        onClick={() => input.current?.click()}
      >
        <Upload size={16} />
        {busy === "read" ? "Memeriksa…" : "Unggah Excel"}
      </button>
      {preview && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Pratinjau unggahan"
            className="flex max-h-[90vh] w-full max-w-5xl flex-col gap-4 rounded-xl bg-white p-5 shadow-xl"
            onKeyDown={(e) => {
              if (e.key === "Escape" && !busy) setPreview(null);
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-bold text-lg">
                Unggah {label} · {year}
              </h2>
              <button
                autoFocus
                type="button"
                aria-label="Tutup pratinjau"
                disabled={!!busy}
                onClick={() => setPreview(null)}
              >
                <X />
              </button>
            </div>
            {preview.errors.length > 0 ? (
              <div
                role="alert"
                className="max-h-[28vh] overflow-auto rounded-lg bg-red-50 p-3 text-sm text-red-800"
              >
                <b>Belum ada data disimpan. Perbaiki file lalu unggah kembali.</b>
                {preview.errors.map((msg, i) => (
                  <p key={i}>{msg}</p>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-700">
                {preview.rows.length} baris siap ditambahkan. Data lama tidak akan ditimpa.
              </p>
            )}
            {!!preview.display.length && (
              <div className="overflow-auto rounded-lg border">
                <table className="w-full text-left text-sm [&_td]:p-3 [&_th]:p-3">
                  <thead className="sticky top-0 bg-slate-100">
                    <tr>
                      <th>Baris</th>
                      {headers(level).map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.display.map((r) => (
                      <tr key={r.line} className="border-t align-top">
                        <td>{r.line}</td>
                        {r.values.map((v, i) => (
                          <td className="min-w-28 break-words" key={i}>
                            {v}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button className={button} disabled={!!busy} onClick={() => setPreview(null)}>
                Batal
              </button>
              <button
                className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                disabled={!!busy || !!preview.errors.length || !preview.rows.length}
                onClick={save}
              >
                {busy ? "Menyimpan…" : "Simpan " + preview.rows.length + " baris"}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
