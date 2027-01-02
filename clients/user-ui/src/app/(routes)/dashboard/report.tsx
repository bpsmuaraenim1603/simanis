import { type ReactNode, useState, useRef, useEffect } from "react";
import { gql, useMutation } from "@apollo/client";
import { fmt, pct, date } from "./ranking";
const fields = [
  ["formula", "Cara menghitung indikator"],
  ["explanation", "Pembahasan dan penjelasan"],
  ["evidence", "Tautan bukti dukung", "url"],
  ["issues", "Kendala"],
  ["solution", "Solusi"],
  ["followUp", "Rencana tindak lanjut"],
  ["responsible", "Penanggung jawab", "text"],
  ["deadline", "Batas waktu tindak lanjut", "date"],
  ["previousEvidence", "Bukti tindak lanjut sebelumnya", "url"],
  ["proxy", "Tautan laporan atau proksi kegiatan", "url"],
];
export type Report = {
  quarter: number;
  revision: number;
  target: number;
  actual: number | null;
  vsQuarter: number | null;
  vsYear: number | null;
  updatedAt: string;
  details?: Record<string, string>;
};
const SAVE = gql`
  mutation SaveSurveyQuarter($input: SurveyQuarterInput!) {
    saveSurveyQuarter(input: $input)
  }
`;
export function ReadModal({
  label,
  title,
  children,
}: {
  label: string;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className="kp-read"
        onClick={() => {
            const panel = ref.current;
            if (!panel) return;
            panel.showModal();
            if (window.matchMedia("(max-width: 767px)").matches) {
              panel.scrollTop = 0;
            }
          }}
      >
        {label}
      </button>
      <dialog ref={ref} aria-label={title}>
        <h2>{title}</h2>
        {children}
        <footer>
          <button
            type="button"
            className="kp-btn"
            onClick={() => ref.current?.close()}
          >
            Tutup
          </button>
        </footer>
      </dialog>
    </>
  );
}
export function ReportRow({
  id,
  quarter,
  name,
  unit,
  annual,
  report,
  manage,
  reload,
}: {
  id: string;
  quarter: number;
  name: string;
  unit: string;
  annual: number;
  report?: Report;
  manage: boolean;
  reload: () => Promise<unknown>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [edit, setEdit] = useState(false),
    [error, setError] = useState("");
  const [save, { loading }] = useMutation(SAVE);
  useEffect(() => {
    if (edit) dialog.current?.showModal();
  }, [edit]);
  const suffix = unit === "Poin" ? " poin" : "%";
  async function submit(form: HTMLFormElement) {
    if (loading) return;
    const f = new FormData(form);
    const input = {
      ikiId: id,
      quarter,
      revision: report?.revision ?? 0,
      target: Number(f.get("target")),
      actual: f.get("actual") === "" ? null : Number(f.get("actual")),
      ...Object.fromEntries(
        fields.map(([k]) => [k, String(f.get(k) ?? "").trim()]),
      ),
    };
    setError("");
    try {
      await save({ variables: { input } });
      setEdit(false);
      await reload();
    } catch (e: any) {
      setError(
        e.networkError
          ? "Koneksi terganggu. Periksa laporan sebelum mencoba lagi."
          : e.message,
      );
    }
  }
  return (
    <div className="kp-report">
      <div className="kp-line">
        <ReadModal
          label={`Lihat laporan PK TW ${quarter}`}
          title={`Laporan PK TW ${quarter} · ${name}`}
        >
          <small>
            Target PK tahunan {fmt(annual)}
            {suffix}
          </small>
          {report ? (
            <>
              <div className="kp-metrics">
                <div>
                  Target TW
                  <b>
                    {fmt(report.target)}
                    {suffix}
                  </b>
                </div>
                <div>
                  Realisasi
                  <b>
                    {report.actual == null ? "—" : fmt(report.actual) + suffix}
                  </b>
                </div>
                <div>
                  Terhadap TW<b>{pct(report.actual, report.target)}</b>
                </div>
                <div>
                  Terhadap PK<b>{pct(report.actual, annual)}</b>
                </div>
              </div>
              {report.details && (
                <div>
                  <h3>
                    Rincian dan bukti · {date(report.updatedAt, true)} WIB
                  </h3>
                  {fields.map(([k, label, type]) => {
                    const v = report.details?.[k];
                    return v ? (
                      <p key={k}>
                        <b>{label}</b>
                        <br />
                        {type === "url" && /^https?:\/\//i.test(v) ? (
                          <a href={v} rel="noopener noreferrer" target="_blank">
                            Buka tautan
                          </a>
                        ) : (
                          v
                        )}
                      </p>
                    ) : null;
                  })}
                </div>
              )}
            </>
          ) : (
            <small>Belum ada laporan triwulan ini.</small>
          )}
        </ReadModal>{" "}
        {manage && (
          <button
            type="button"
            className="kp-btn"
            onClick={() => {
              setEdit(true);
              setError("");
            }}
          >
            {report ? "Edit laporan" : "Isi laporan"}
          </button>
        )}
      </div>
      {manage && edit && (
        <dialog
          aria-label={`Isi laporan PK TW ${quarter}`}
          ref={dialog}
          onCancel={(e) => {
            e.preventDefault();
            if (!loading) setEdit(false);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit(e.currentTarget);
            }}
          >
            <h2>
              Laporan TW {quarter} · {name}
            </h2>
            <small>
              Target PK tahunan {fmt(annual)}
              {suffix}. Kosongkan realisasi jika belum tersedia.
            </small>
            <div className="kp-metrics">
              {["target", "actual"].map((k, i) => (
                <label key={k}>
                  {i ? "Realisasi" : "Target TW"} ({unit})
                  <input
                    required={!i}
                    type="number"
                    min="0"
                    step="any"
                    name={k}
                    defaultValue={(i ? report?.actual : report?.target) ?? ""}
                  />
                </label>
              ))}
            </div>
            {fields.map(([k, label, type]) => (
              <label key={k}>
                {label}
                {k === "explanation" ? " *" : ""}
                {type ? (
                  <input
                    type={type}
                    name={k}
                    maxLength={4000}
                    defaultValue={report?.details?.[k] ?? ""}
                  />
                ) : (
                  <textarea
                    required={k === "explanation"}
                    name={k}
                    maxLength={4000}
                    defaultValue={report?.details?.[k] ?? ""}
                  />
                )}
              </label>
            ))}
            {error && (
              <p role="alert" className="text-red-700">
                {error}
              </p>
            )}
            <footer>
              <button
                type="button"
                disabled={loading}
                onClick={() => setEdit(false)}
              >
                Batal
              </button>
              <button className="kp-btn" disabled={loading}>
                Simpan laporan
              </button>
            </footer>
          </form>
        </dialog>
      )}
      {!edit && error && <p role="alert">{error}</p>}
    </div>
  );
}
