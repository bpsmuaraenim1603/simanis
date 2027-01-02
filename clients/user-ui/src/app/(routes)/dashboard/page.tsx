"use client";
import { useState, useMemo } from "react";
import { gql, useMutation, useQuery } from "@apollo/client";
import { RefreshCw, CalendarDays } from "lucide-react";
import MonthlyStaffUsageWidget from "@/src/components/MonthlyStaffUsageWidget";
import { Bar, WorkCard, Work, Participant, pct, date, fmt } from "./ranking";
import { Report, ReportRow, ReadModal } from "./report";
import "./performance.css";

const BOARD = gql`
  query SurveyPerformance($year: Int!, $choice: String!) {
    surveyPerformance(year: $year, choice: $choice)
  }
`;
const SAVE = gql`
  mutation ChooseSurveyIki(
    $ikiId: String!
    $name: String!
    $outcome: String!
    $target: Float!
    $expectedId: String!
  ) {
    chooseSurveyIki(
      ikiId: $ikiId
      name: $name
      outcome: $outcome
      target: $target
      expectedId: $expectedId
    )
  }
`;
const quarters = [
  "Januari – Maret",
  "April – Juni",
  "Juli – September",
  "Oktober – Desember",
];
type Option = { id: string; code: string; name: string };
type Employee = {
  name: string;
  id: string;
  own: boolean;
  employee: string;
  ids: string[];
  outcome?: string;
  target: number;
};
type Item = {
  id: string;
  team: string;
  name: string;
  chief: string;
  manage: boolean;
  canChoose: boolean;
  reports: Report[];
  employees: Employee[];
  acts: Work[];
  target?: number;
  outcome?: string;
};
type WarningRow = {
  employee: string;
  own: boolean;
  activity: string | null;
  indicator: string | null;
  parent: string | null;
  team: string;
  code: string | null;
};
export type Board = {
  warnings?: WarningRow[];
  list: Option[];
  year: number;
  selected?: string;
  iku?: Option & {
    unit: string;
    objective: string;
    outcome: string;
    target: number;
    activityTarget: number;
  };
  items: Item[];
  personal?: Array<Work & { person: Participant }>;
};
function count(acts: Work[]) {
  return acts.filter((a) => a.complete).length;
}
function Progress({ acts }: { acts: Work[] }) {
  return (
    <span>
      {pct(count(acts), acts.length)} · {count(acts)}/{acts.length} selesai
    </span>
  );
}
function MyIki({
  items,
  reload,
}: {
  items: Item[];
  reload: () => Promise<unknown>;
}) {
  const [id, select] = useState(""),
    [msg, notify] = useState("");
  const [save, { loading }] = useMutation(SAVE);
  const choices = items.filter((i) => i.canChoose);
  const item = choices.find((i) => i.id === id),
    mine = item?.employees.find((e) => e.own);
  if (!choices.length) return null;
  return (
    <details className="kp-own">
      <summary>Susun IKI Pegawai saya</summary>
      <label>
        IKI Ketua Tim
        <select
          value={id}
          onChange={(e) => {
            select(e.target.value);
            notify("");
          }}
        >
          <option value="">Pilih induk IKI</option>
          {choices.map((i) => (
            <option key={i.id} value={i.id}>
              {i.team} · {i.name}
            </option>
          ))}
        </select>
      </label>
      {item && (
        <form
          key={item.id + (mine?.id ?? "")}
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            notify("");
            try {
              await save({
                variables: {
                  ikiId: item.id,
                  name: f.get("name"),
                  outcome: f.get("outcome"),
                  target: Number(f.get("target")),
                  expectedId: mine?.id ?? "",
                },
              });
              await reload();
              notify("IKI Anda tersimpan.");
            } catch (err: any) {
              notify(err.message);
            }
          }}
        >
          <small>
            Induk · {item.name} · {item.chief}. Capaian mengikuti kegiatan yang
            Anda ikuti di bawah IKI ini.
          </small>
          <label>
            Sasaran pegawai
            <textarea
              required
              name="outcome"
              maxLength={1500}
              defaultValue={mine?.outcome ?? ""}
            />
          </label>
          <label>
            IKI Pegawai
            <textarea
              required
              name="name"
              maxLength={500}
              defaultValue={mine?.name ?? ""}
            />
          </label>
          <label>
            Target kegiatan selesai (%)
            <input
              name="target"
              required
              type="number"
              min={0}
              max={100}
              step="any"
              defaultValue={mine?.target ?? 100}
            />
          </label>
          <button className="kp-btn" disabled={loading}>
            {mine ? "Perbarui IKI saya" : "Simpan IKI saya"}
          </button>
        </form>
      )}
      {msg && <p role="status">{msg}</p>}
    </details>
  );
}
function Annual({ items }: { items: Item[] }) {
  return (
    <details className="kp-own">
      <summary>
        PK dan capaian tahunan per IKI · {items.length} IKI Ketua Tim
      </summary>
      {items.map((i) => (
        <div className="kp-group" key={i.id}>
          <b>
            {i.team} · {i.chief}
          </b>
          <p>{i.name}</p>
          <small>
            {i.outcome || "Sasaran belum diisi"} · Target {fmt(i.target)}% ·{" "}
            <Progress acts={i.acts} />
          </small>
          <div className="kp-employees">
            {i.employees.map((e) => {
              const linked = i.acts.filter((a) => e.ids.includes(a.id));
              return (
                <table key={e.id} aria-label={"Capaian " + e.employee}>
                  <colgroup>
                    <col />
                    <col style={{ width: "34%" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th colSpan={2}>
                        {e.employee}
                        {e.own ? " (saya)" : ""}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>
                        <small>IKI Pegawai</small>
                        {e.name}
                        <small>{e.outcome || "Sasaran belum diisi"}</small>
                      </td>
                      <td>
                        <small>Progres</small>
                        {linked.length ? (
                          <>
                            <b>{pct(count(linked), linked.length)}</b>
                            <Bar n={count(linked)} d={linked.length} />
                            <small>
                              {count(linked)}/{linked.length} selesai
                            </small>
                          </>
                        ) : (
                          <b>Belum ada kegiatan</b>
                        )}
                        <small>Target {fmt(e.target)}%</small>
                      </td>
                    </tr>
                  </tbody>
                </table>
              );
            })}
          </div>
        </div>
      ))}
    </details>
  );
}
function Warnings({ rows, year }: { rows: WarningRow[]; year: number }) {
  if (!rows.length) return null;
  return (
    <details className="kp-warnings" open={rows.some((w) => w.own)}>
      <summary>
        Perlu diperiksa · {rows.length} peringatan IKI Pegawai tahun {year}
      </summary>
      {[true, false].map((missing) => {
        const list = rows.filter((w) => Boolean(w.activity) === missing);
        if (!list.length) return null;
        return (
          <section key={String(missing)}>
            <h3>
              {missing
                ? "Kegiatan tanpa IKI Pegawai yang sesuai"
                : "IKI Pegawai tanpa kegiatan terhubung"}{" "}
              ({list.length})
            </h3>
            {list.map((w, j) => (
              <div key={j}>
                <b>
                  {w.employee}
                  {w.own ? " (saya)" : ""}
                </b>{" "}
                · {w.team}
                <p>{w.activity || w.indicator}</p>
                <small>
                  {w.parent
                    ? w.code + " · " + w.parent
                    : "Kegiatan belum memiliki IKI Ketua Tim."}
                </small>
                <p>
                  {missing
                    ? w.parent
                      ? "Pilih IKU terkait lalu susun IKI Pegawai di bawah IKI Ketua Tim ini."
                      : "Hubungkan kegiatan dengan IKI Ketua Tim di Manajemen Tim."
                    : "Periksa penugasan pegawai dan IKI Ketua Tim pada kegiatan tahun ini."}
                </p>
              </div>
            ))}
          </section>
        );
      })}
    </details>
  );
}
function Staff({
  board,
  reload,
}: {
  board: Board;
  reload: () => Promise<unknown>;
}) {
  const { iku, items } = board;
  const [search, find] = useState("");
  const all = items.flatMap((i) => i.acts);
  const match = (a: Work) =>
    a.name.toLowerCase().includes(search.trim().toLowerCase());
  return (
    <>
      {board.selected !== "activities" && !board.list.length && (
        <p className="kp-own">
          Belum ada IKU terdaftar pada tahun {board.year}. Kegiatan tanpa kaitan
          indikator ditampilkan di bawah.
        </p>
      )}
      {iku && (
        <div className="kp-intro">
          <small>
            {iku.code} · PK {board.year}
          </small>
          <h2>{iku.name}</h2>
          <details className="kp-purpose">
            <summary>Tujuan dan sasaran</summary>
            <p>
              <b>Tujuan</b> · {iku.objective}
            </p>
            <p>
              <b>Sasaran</b> · {iku.outcome}
            </p>
          </details>
          <div className="kp-metrics">
            <div>
              Target PK tahunan
              <b>
                {fmt(iku.target)} {iku.unit}
              </b>
            </div>
            <div>
              Target kegiatan<b>{fmt(iku.activityTarget)}%</b>
            </div>
            <div>
              Kegiatan selesai
              <b>
                {count(all)} / {all.length}
              </b>
            </div>
            <div>
              Progres tahunan<b>{pct(count(all), all.length)}</b>
            </div>
          </div>
          <MyIki items={items} reload={reload} />
          <Annual items={items} />
        </div>
      )}
      <div className="kp-line">
        <h2>Realisasi per triwulan</h2>
        <input
          placeholder="Cari kegiatan"
          aria-label="Cari kegiatan"
          value={search}
          onChange={(e) => find(e.target.value)}
        />
      </div>
      <small>
        Kegiatan dikelompokkan menurut bulan mulai (WIB). Selesai jika tanggal
        akhir tercapai dan seluruh target sampel tercacah. Pencarian menyaring
        grafik dan kartu. Persentase triwulan tetap mencakup seluruh kegiatan.
        {iku && "Realisasi PK diisi terpisah oleh Ketua Tim."} Tanda — berarti
        belum tersedia atau pembagi nol.
      </small>
      {iku && (
        <ReadModal
          label="Perbandingan target dan realisasi PK per triwulan"
          title={`Laporan PK ${iku.code} tahun ${board.year}`}
        >
          <small>
            Realisasi dilaporkan tiap IKI Ketua Tim dalam satuan {iku.unit}.
            Laporan tim tidak dijumlahkan karena dapat mengukur keluaran yang
            sama.
          </small>
          {items.map((i) => (
            <div className="kp-group" key={i.id}>
              <b>
                {i.team} · {i.name}
              </b>
              <div className="kp-metrics">
                {quarters.map((_, k) => {
                  const r = i.reports.find((x) => x.quarter === k + 1);
                  return (
                    <div key={k}>
                      TW {k + 1}
                      <b>
                        {fmt(r?.actual)} / {fmt(r?.target)}
                      </b>
                      <small>Terhadap TW {pct(r?.actual, r?.target)}</small>
                      <small>Terhadap PK {pct(r?.actual, iku.target)}</small>
                      {r?.actual != null && <Bar n={r.actual} d={r.target} />}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </ReadModal>
      )}
      <div className="kp-quarter-links">
        {quarters.map((_, k) => {
          const rows = all.filter((a) => a.quarter === k + 1);
          return (
            <a href={"#tw" + k} key={k}>
              <b>
                TW {k + 1} · {pct(count(rows), rows.length)}
              </b>
              <Bar n={count(rows)} d={rows.length} />
              <small>
                {count(rows)} dari {rows.length} selesai
              </small>
            </a>
          );
        })}
      </div>
      {quarters.map((_, k) => {
        const q = k + 1,
          rows = all.filter((a) => a.quarter === q);
        const shown = rows
          .filter(match)
          .sort(
            (a, b) =>
              a.start.localeCompare(b.start) ||
              a.name.localeCompare(b.name, "id"),
          );
        return (
          <section className="kp-quarter" key={q} id={"tw" + k}>
            <div className="kp-line">
              <h2>Triwulan {q}</h2>
              <Progress acts={rows} />
            </div>
            {!iku && shown.length > 0 && (
              <div className="kp-chart">
                <div className="kp-key">
                  <span>Disetujui</span>
                  <span>Dicacah, belum disetujui</span>
                  <span>Sisa target</span>
                </div>
              </div>
            )}
            {!rows.length && <p>Belum ada kegiatan pada triwulan ini.</p>}
            {!!rows.length && !rows.some(match) && (
              <p>Tidak ada kegiatan yang cocok.</p>
            )}
            {iku && (
              <details className="kp-ikilist">
                <summary>IKI dan laporan triwulan</summary>
                {items.map((i) => {
                  const acts = i.acts
                    .filter((a) => a.quarter === q)
                    .sort((a, b) => a.start.localeCompare(b.start));
                  const report = i.reports.find((r) => r.quarter === q);
                  if (!acts.length && !report && !i.manage) return null;
                  if (search && !acts.some(match)) return null;
                  return (
                    <details key={i.id} className="kp-compact">
                      <summary>
                        {i.team} · {i.name} <Progress acts={acts} />
                      </summary>
                      <small>
                        {i.team} · {i.chief}
                      </small>

                      {iku && (
                        <>
                          <p>{i.outcome || iku.outcome}</p>
                          <small>
                            IKI Ketua Tim · <Progress acts={acts} /> · Target
                            tahunan {fmt(i.target)}%
                          </small>
                          {i.employees.length > 0 && acts.length > 0 && (
                            <details className="kp-sub">
                              <summary>
                                IKI Pegawai · {i.employees.length}
                              </summary>
                              {i.employees.map((e) => (
                                <div key={e.id} className="kp-sub">
                                  <b>
                                    {e.employee} · {e.name}
                                  </b>
                                  <small>
                                    {e.outcome || "Sasaran belum diisi"} ·{" "}
                                    <Progress
                                      acts={acts.filter((a) =>
                                        e.ids.includes(a.id),
                                      )}
                                    />
                                  </small>
                                </div>
                              ))}
                            </details>
                          )}
                          {acts.length > 0 && (
                            <details className="kp-sub">
                              <summary>
                                Kegiatan terkait ({acts.length})
                              </summary>
                              <div className="kp-cards">
                                {acts.filter(match).map((a) => (
                                  <WorkCard
                                    key={a.id}
                                    a={a}
                                    team={i.team}
                                    indicator={i.name}
                                    employees={i.employees.filter((e) =>
                                      e.ids.includes(a.id),
                                    )}
                                  />
                                ))}
                              </div>
                            </details>
                          )}
                          <ReportRow
                            id={i.id}
                            quarter={q}
                            name={i.name}
                            unit={iku.unit}
                            annual={iku.target}
                            report={report}
                            manage={i.manage}
                            reload={reload}
                          />
                        </>
                      )}
                    </details>
                  );
                })}
              </details>
            )}
            {!iku && (
              <div className="kp-cards">
                {shown.map((a) => {
                  const i = items.find((item) => item.acts.includes(a))!;
                  return (
                    <WorkCard
                      a={a}
                      key={a.id}
                      team={i.team}
                      indicator=""
                      employees={i.employees.filter((e) =>
                        e.ids.includes(a.id),
                      )}
                    />
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
function ExcelExport({ year, iku, items }: { year: number; iku: NonNullable<Board["iku"]>; items: Board["items"] }) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function download() {
    setBusy(true);
    setMessage("");
    try {
      const lib = await import("./annualExcel");
      const buffer = await lib.exportAnnual({ year, iku, items });
      const code = iku.code.replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 80);
      const url = URL.createObjectURL(
        new Blob([buffer], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "SIMANIS-IKU-" + code + "-" + year + ".xlsx";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setMessage("File Excel IKU " + iku.code + " tahun " + year + " siap diunduh.");
    } catch {
      setMessage("Ekspor gagal. Periksa koneksi lalu coba kembali.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="kp-line">
      <button
        className="kp-btn"
        type="button"
        disabled={busy}
        onClick={download}
      >
        {busy ? "Menyiapkan Excel…" : "Ekspor Excel IKU " + iku.code + " · " + year}
      </button>
      <small role="status">
        {message || "Hanya IKU terpilih beserta IKI, laporan TW I–IV, dan kegiatan terkait."}
        </small>
    </div>
  );
}
export default function Dashboard() {
  const current = new Date(Date.now() + 7 * 3600000).getUTCFullYear();
  const [indicators, setIndicators] = useState(false);
  const [year, setYear] = useState(current),
    [choice, choose] = useState("");
  const { data, error, loading, refetch } = useQuery<{
    surveyPerformance: string;
  }>(BOARD, {
    variables: { year, choice: indicators ? choice : "activities" },
    fetchPolicy: "no-cache",
    notifyOnNetworkStatusChange: true,
  });
  const board = useMemo<Board | undefined>(
    () =>
      data?.surveyPerformance ? JSON.parse(data.surveyPerformance) : undefined,
    [data],
  );
  const selected = board?.selected ?? board?.iku?.id ?? "unlinked";
  const chosenIku = board?.list.find((i) => i.id === selected);
  return (
    <div className="kp max-w-screen-xl mx-auto px-3 sm:px-6 md:px-8 py-4 font-Poppins">
      <header className="kp-line page-title p-3 md:p-4">
        <h1>Beranda · Monitoring kinerja</h1>
        <div className="kp-line">
          <CalendarDays size={18} />
          <select
            aria-label="Tahun kinerja"
            value={year}
            onChange={(e) => {
              setYear(+e.target.value);
              choose("");
            }}
          >
            {Array.from({ length: 14 }, (_, i) => current + 2 - i).map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
          <button
            type="button"
            className="kp-btn"
            disabled={loading}
            onClick={() => void refetch().catch(() => {})}
          >
            <RefreshCw size={15} /> Perbarui
          </button>
        </div>
      </header>
      <nav className="kp-tabs" aria-label="Tampilan Beranda">
        <button
          type="button"
          aria-pressed={!indicators}
          onClick={() => setIndicators(false)}
        >
          Kegiatan dan Petugas
        </button>
        <button
          type="button"
          aria-pressed={indicators}
          onClick={() => setIndicators(true)}
        >
          Indikator Kinerja Utama
        </button>
      </nav>
      {error ? (
        <p role="alert">
          Monitoring belum dapat dimuat. Periksa jaringan atau hubungi pengelola
          SIMANIS.
        </p>
      ) : !board || board.year !== year ? (
        <p role="status">Memuat kinerja…</p>
      ) : (
        <>
          {!indicators && !board.personal && (
            <MonthlyStaffUsageWidget key={year} year={year} />
          )}
          {indicators && !board.personal && (
            <Warnings key={year} rows={board.warnings ?? []} year={year} />
          )}
          {indicators && !!board.list.length && (
            <label>
              Indikator Kinerja Utama
              <span className="kp-iku-choice">
                <span aria-hidden="true" className="kp-iku-value">
                  {chosenIku ? `${chosenIku.code} · ${chosenIku.name}` : "Kegiatan tanpa IKU / IKI"}
                </span>
                <select value={selected} onChange={(e) => choose(e.target.value)}>
                  {board.list.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.code} · {i.name}
                    </option>
                  ))}
                  <option value="unlinked">Kegiatan tanpa IKU / IKI</option>
                </select>
              </span>
            </label>
          )}
          {indicators && !board.personal && board.iku && (
            <ExcelExport
              key={year + ":" + board.iku.id}
              year={year}
              iku={board.iku}
              items={board.items}
            />
          )}
          {indicators && !board.list.length ? (
            <section className="kp-own">
              <h2>Belum ada indikator untuk {year}</h2>
              <p>
                Seluruh progres penugasan tetap tersedia di tab Kegiatan dan
                Petugas.
              </p>
            </section>
          ) : board.personal ? (
            <>
              <h2>Capaian saya</h2>
              {quarters.map((_, k) => {
                const list = board.personal!.filter((a) => a.quarter === k + 1);
                return (
                  <section className="kp-quarter" key={k}>
                    <h3>Triwulan {k + 1}</h3>
                    {!list.length && <small>Belum ada penugasan.</small>}
                    {list.map((a) => (
                      <div key={a.id} className="kp-group">
                        <b>{a.name}</b>
                        <small>
                          {date(a.start)} – {date(a.end)}
                        </small>
                        <p>
                          {a.person.done} / {a.person.target} sampel ·{" "}
                          {pct(a.person.done, a.person.target)} ·{" "}
                          {a.person.approved} disetujui
                        </p>
                        <Bar n={a.person.done} d={a.person.target} />
                      </div>
                    ))}
                  </section>
                );
              })}
            </>
          ) : (
            <Staff key={year + selected} board={board} reload={refetch} />
          )}
        </>
      )}
    </div>
  );
}
