"use client";

import { useState, useEffect, Fragment, type FormEvent } from "react";
import { useQuery, useMutation } from "@apollo/client";
import {
  Plus,
  Pencil,
  Trash2,
  X,
  RefreshCw,
  ChevronDown,
  Search,
  ArrowLeft,
  ArrowRight,
} from "lucide-react";
import Link from "next/link";
import toast from "react-hot-toast";
import {
  ANNUAL_INDICATORS,
  SAVE_IKU,
  SAVE_IKI,
  DELETE_IKU,
  DELETE_IKI,
  type Board,
  type Iku,
  type Iki,
  type Activity,
} from "@/src/graphql/actions/indicators";

const field =
  "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100";
const primary =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50";
const secondary =
  "inline-flex items-center justify-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40";
const text = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const date = (s: string) =>
  new Date(s).toLocaleDateString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const currentYear = () =>
  Number(
    new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Asia/Jakarta" }).format(new Date()),
  );
type Draft = {
  kind: "IKU" | "IKI";
  id?: string;
  code: string;
  name: string;
  objective: string;
  outcome: string;
  target: string;
  teamId: string;
  ikuId: string;
  locked: boolean;
};

function Progress({ item }: { item: Iku }) {
  if (item.percent === null)
    return <span className="text-xs text-slate-500">Belum ada kegiatan</span>;
  const reached = item.completed * 100 >= item.target * item.total;
  return (
    <div className="min-w-32 space-y-1">
      <div className="flex items-center justify-between gap-3">
        <b className={reached ? "text-emerald-700" : "text-blue-700"}>{text(item.percent)}%</b>
        <span className="text-xs text-slate-600">
          {item.completed}/{item.total}
        </span>
      </div>
      <div className="h-2 rounded-full bg-slate-200">
        <div
          style={{ width: item.percent + "%" }}
          className={"h-full rounded-full " + (reached ? "bg-emerald-600" : "bg-blue-600")}
        />
      </div>
      <div className="text-xs text-slate-600">Target {text(item.target)}%</div>
    </div>
  );
}
function Details({ item }: { item: Iki }) {
  return (
    <div className="rounded-lg border bg-white p-4">
      <div className="font-semibold">{item.name}</div>
      <div className="mb-2 text-xs text-slate-600">
        {item.team} · {item.chief}
      </div>
      {!item.activities.length ? (
        <p>Belum ada kegiatan.</p>
      ) : (
        item.activities.map((a: Activity) => {
          const pending = new Date(a.endDate).getTime() > Date.now();
          return (
            <div className="grid gap-1 border-t py-2 sm:grid-cols-[2fr_1fr_1fr_1fr]" key={a.id}>
              <span>{a.name}</span>
              <span>Akhir {date(a.endDate)}</span>
              <span>
                {a.collected} / {a.target} sampel
              </span>
              <span className={a.complete ? "font-semibold text-emerald-700" : "text-amber-800"}>
                {a.complete
                  ? "Selesai"
                  : a.target <= 0
                    ? "Target belum diisi"
                    : pending && a.collected < a.target
                      ? "Masih berjalan"
                      : pending
                        ? "Menunggu waktu akhir"
                        : "Target belum tercapai"}
              </span>
            </div>
          );
        })
      )}
    </div>
  );
}

export default function IndicatorsPage() {
  const [year, setYear] = useState(currentYear);
  const [tab, setTab] = useState<"IKU" | "IKI">("IKU");
  const [search, setSearch] = useState("");
  const [parent, setParent] = useState("");
  const [expanded, setExpanded] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const y = Number(new URLSearchParams(window.location.search).get("tahun"));
    if (Number.isInteger(y) && y >= 1900 && y <= 9999) setYear(y);
  }, []);
  const { data, error, loading, refetch } = useQuery<Board>(ANNUAL_INDICATORS, {
    variables: { year },
    fetchPolicy: "network-only",
    pollInterval: 60000,
  });
  const [saveIku] = useMutation(SAVE_IKU);
  const [saveIki] = useMutation(SAVE_IKI);
  const [removeIku] = useMutation(DELETE_IKU);
  const [removeIki] = useMutation(DELETE_IKI);
  const board = data?.annualIndicators;
  const list = [...(board?.indicators ?? [])].sort((a, b) =>
    a.code.localeCompare(b.code, "id", { numeric: true }),
  );
  const teams = board?.teams ?? [];
  const all = list.flatMap((iku) => iku.items.map((iki) => ({ iku, iki })));
  const find = (...fields: string[]) =>
    fields.join(" ").toLocaleLowerCase("id").includes(search.trim().toLocaleLowerCase("id"));
  const matches = list.filter((i) => find(i.code, i.name, i.objective, i.outcome));
  const children = all.filter(
    ({ iku, iki }) =>
      (!parent || parent === iku.id) && find(iku.code, iku.name, iki.name, iki.team, iki.chief),
  );
  const total = list.reduce((n, i) => n + i.total, 0),
    done = list.reduce((n, i) => n + i.completed, 0);
  function switchTab(next: "IKU" | "IKI", id = "") {
    setTab(next);
    setParent(id);
    setExpanded("");
    setSearch("");
  }
  function edit(iku?: Iku, iki?: Iki) {
    setDraft({
      kind: tab,
      id: tab === "IKU" ? iku?.id : iki?.id,
      code: iku?.code ?? "",
      name: (tab === "IKU" ? iku?.name : iki?.name) ?? "",
      objective: iku?.objective ?? "",
      outcome: iku?.outcome ?? "",
      target: iku ? String(iku.target) : "",
      teamId: iki?.teamId ?? (teams.length === 1 ? teams[0].id : ""),
      ikuId: iku?.id ?? parent,
      locked: !!iki?.activities.length,
    });
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft || busy) return;
    const { kind, id, name, teamId, ikuId, objective, outcome, code, target } = draft;
    setBusy(true);
    try {
      if (kind === "IKU")
        await saveIku({
          variables: {
            input: { id, name, code, objective, outcome, target: Number(target), year },
          },
        });
      else await saveIki({ variables: { input: { id, name, teamId, ikuId } } });
      setDraft(null);
      switchTab(kind, kind === "IKI" && parent ? ikuId : "");
      toast.success(kind + " tersimpan.");
      await refetch();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string, label: string) {
    if (busy || !window.confirm("Hapus " + tab + " “" + label + "”?")) return;
    setBusy(true);
    try {
      const mutate = tab === "IKU" ? removeIku : removeIki;
      await mutate({ variables: { id } });
      setExpanded("");
      toast.success(tab + " dihapus.");
      await refetch();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function actions(iku: Iku, iki?: Iki) {
    const item = iki ?? iku;
    const reason = iki ? iki.activities.length + " kegiatan" : iku.items.length + " IKI";
    const linked = iki ? iki.activities.length : iku.items.length;
    return item.editable ? (
      <div className="flex flex-wrap gap-1">
        <button type="button" disabled={busy} className={secondary} onClick={() => edit(iku, iki)}>
          <Pencil size={14} />
          Edit
        </button>
        <button
          type="button"
          className={secondary + " text-red-700"}
          disabled={busy || !!linked}
          onClick={() => remove(item.id, item.name)}
          title={linked ? "Masih terhubung dengan " + reason : "Hapus"}
        >
          <Trash2 size={14} />
          Hapus
        </button>
        {!!linked && (
          <span className="block w-full text-xs text-slate-500">Terhubung ke {reason}</span>
        )}
      </div>
    ) : (
      <span className="text-xs text-slate-500">Hanya lihat</span>
    );
  }
  function toggle(id: string) {
    setExpanded(expanded === id ? "" : id);
  }
  const update = (v: Partial<Draft>) => setDraft((d) => d && { ...d, ...v });
  const count = tab === "IKU" ? matches.length : children.length;
  const disabled = tab === "IKI" && (!list.length || !teams.length);
  return (
    <main className="mx-auto max-w-screen-2xl space-y-4 px-3 py-6 text-slate-800 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-orange-50 p-4 shadow-sm">
        <h1 className="text-xl font-bold">IKU dan IKI Ketua Tim</h1>
        <div className="flex items-center gap-2">
          <button
            className={secondary}
            aria-label="Tahun sebelumnya"
            disabled={year <= 1900 || busy}
            onClick={() => {
              switchTab(tab);
              setYear(year - 1);
            }}
          >
            <ArrowLeft size={16} />
          </button>
          <select
            aria-label="Tahun pemantauan"
            className={field + " font-semibold"}
            value={year}
            disabled={busy}
            onChange={(e) => {
              switchTab(tab);
              setYear(Number(e.target.value));
            }}
          >
            {Array.from(
              new Set([year, ...Array.from({ length: 11 }, (_, i) => currentYear() - 5 + i)]),
            )
              .sort((a, b) => a - b)
              .map((y) => (
                <option key={y}>{y}</option>
              ))}
          </select>
          <button
            className={secondary}
            aria-label="Tahun berikutnya"
            disabled={year >= 9999 || busy}
            onClick={() => {
              switchTab(tab);
              setYear(year + 1);
            }}
          >
            <ArrowRight size={16} />
          </button>
          <button
            title="Perbarui capaian"
            aria-label="Perbarui capaian"
            className={secondary}
            onClick={() => void refetch().catch((e) => toast.error(e.message))}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </header>
      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 p-4 text-red-800">
          {error.message}
        </p>
      ) : !board ? (
        <p>{loading ? "Memuat indikator…" : "Data belum tersedia."}</p>
      ) : (
        <>
          <section className="rounded-xl border bg-white p-4 shadow-sm">
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <b>{list.length} IKU</b>
              <b>{all.length} IKI Ketua Tim</b>
              <b>
                {done} dari {total} kegiatan terhubung selesai
              </b>
            </div>
            <p className="mt-2 text-sm text-slate-600">
              Capaian setiap IKU adalah persentase kegiatan selesai dari seluruh kegiatan yang
              terhubung pada tahun mulai {year}. Kegiatan selesai jika waktu akhirnya sudah tercapai
              dan sampel selesai dicacah mencapai 100% target. Data diperbarui setiap menit.
            </p>
            {board.unlinked > 0 && (
              <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                {board.unlinked} kegiatan pada tim yang Anda kelola belum memiliki IKI dan belum
                dihitung.{" "}
                <Link href="/admin?tab=kegiatan" className="font-semibold underline">
                  Lengkapi di Manajemen Tim
                </Link>
              </p>
            )}
          </section>
          <section className="overflow-hidden rounded-xl border bg-white shadow-sm">
            <div className="flex flex-wrap gap-2 border-b px-4 pt-2">
              {(["IKU", "IKI"] as const).map((t) => (
                <button
                  key={t}
                  aria-pressed={tab === t}
                  onClick={() => switchTab(t)}
                  className={
                    "border-b-2 px-4 py-3 text-sm font-semibold " +
                    (tab === t
                      ? "border-blue-700 text-blue-700"
                      : "border-transparent text-slate-500")
                  }
                >
                  {t === "IKU" ? "IKU" : "IKI Ketua Tim"}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3 p-4">
              <label className="relative min-w-52 flex-1">
                <Search size={16} className="absolute left-3 top-3 text-slate-400" />
                <input
                  className={field + " pl-9"}
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={
                    tab === "IKU"
                      ? "Cari kode, indikator, tujuan, atau sasaran"
                      : "Cari IKI, ketua, tim, atau IKU"
                  }
                  aria-label="Cari indikator"
                />
              </label>
              {tab === "IKI" && (
                <select
                  className={field + " max-w-xs"}
                  aria-label="Filter IKU"
                  value={parent}
                  onChange={(e) => setParent(e.target.value)}
                >
                  <option value="">Semua IKU</option>
                  {list.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.code} — {i.name}
                    </option>
                  ))}
                </select>
              )}
              <button className={primary} disabled={busy || disabled} onClick={() => edit()}>
                <Plus size={17} />
                Tambah {tab === "IKI" ? "IKI Ketua Tim" : "IKU"}
              </button>
            </div>
            {disabled && (
              <p className="px-4 pb-4 text-sm text-amber-800">
                {!list.length
                  ? "Tambahkan IKU untuk tahun ini terlebih dahulu."
                  : "Daftarkan tim dan ketuanya di Manajemen Tim terlebih dahulu."}
              </p>
            )}
            <div className="max-h-[62vh] overflow-auto">
              <table className="w-full min-w-[980px] text-left text-sm [&_td]:px-4 [&_td]:py-4 [&_td]:align-top [&_th]:px-4 [&_th]:py-3">
                <thead className="sticky top-0 z-10 bg-slate-100 text-xs font-semibold text-slate-700">
                  <tr>
                    {(tab === "IKU"
                      ? [
                          "Indikator kinerja",
                          "Tujuan",
                          "Sasaran kegiatan",
                          "Capaian",
                          "IKI",
                          "Aksi",
                        ]
                      : ["IKU", "IKI Ketua Tim", "Tim dan ketua", "Kegiatan selesai", "Aksi"]
                    ).map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {tab === "IKU"
                    ? matches.map((i) => (
                        <Fragment key={i.id}>
                          <tr className="hover:bg-slate-50">
                            <td className="min-w-56 max-w-sm">
                              <div className="font-bold text-blue-800">{i.code}</div>
                              {i.name}
                            </td>
                            <td className="max-w-xs">{i.objective}</td>
                            <td className="max-w-xs">{i.outcome}</td>
                            <td>
                              <Progress item={i} />
                            </td>
                            <td>
                              <button
                                className="whitespace-nowrap text-blue-700 underline"
                                onClick={() => switchTab("IKI", i.id)}
                              >
                                {i.items.length} IKI
                              </button>
                            </td>
                            <td>{actions(i)}</td>
                          </tr>
                        </Fragment>
                      ))
                    : children.map(({ iku, iki }) => (
                        <Fragment key={iki.id}>
                          <tr className="hover:bg-slate-50">
                            <td className="max-w-xs">
                              <b className="block text-blue-800">{iku.code}</b>
                              {iku.name}
                            </td>
                            <td className="max-w-sm">{iki.name}</td>
                            <td>
                              <b>{iki.team}</b>
                              <br />
                              {iki.chief}
                            </td>
                            <td>
                              <button
                                className={secondary}
                                aria-expanded={expanded === iki.id}
                                onClick={() => toggle(iki.id)}
                              >
                                {iki.activities.filter((a) => a.complete).length}/
                                {iki.activities.length}
                                <ChevronDown size={16} />
                              </button>
                            </td>
                            <td>{actions(iku, iki)}</td>
                          </tr>
                          {expanded === iki.id && (
                            <tr className="bg-slate-50">
                              <td colSpan={5}>
                                <Details item={iki} />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      ))}
                </tbody>
              </table>
              {!count && (
                <div className="p-8 text-center text-sm text-slate-500">
                  {search
                    ? "Tidak ada indikator yang cocok."
                    : "Belum ada " + tab + " untuk pilihan ini."}
                </div>
              )}
            </div>
          </section>
        </>
      )}
      {draft && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4">
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Formulir indikator"
            className="max-h-[90vh] w-full max-w-2xl space-y-4 overflow-auto rounded-xl bg-white p-6 text-sm shadow-xl"
            onSubmit={save}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !busy) setDraft(null);
            }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">
                {draft.id ? "Edit" : "Tambah"} {draft.kind === "IKI" ? "IKI Ketua Tim" : "IKU"} ·{" "}
                {year}
              </h2>
              <button
                type="button"
                aria-label="Tutup"
                disabled={busy}
                onClick={() => setDraft(null)}
              >
                <X />
              </button>
            </div>
            {draft.kind === "IKU" ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <label>
                    Kode IKU
                    <input
                      required
                      autoFocus
                      maxLength={50}
                      className={field}
                      value={draft.code}
                      placeholder="IKU 1.1.1"
                      onChange={(e) => update({ code: e.target.value })}
                    />
                  </label>
                  <label>
                    Target capaian (%)
                    <input
                      type="number"
                      required
                      min={0}
                      max={100}
                      step="0.01"
                      className={field}
                      value={draft.target}
                      onChange={(e) => update({ target: e.target.value })}
                    />
                  </label>
                </div>
                <label className="block">
                  Tujuan
                  <textarea
                    required
                    maxLength={1500}
                    className={field}
                    value={draft.objective}
                    onChange={(e) => update({ objective: e.target.value })}
                  />
                </label>
                <label className="block">
                  Sasaran kegiatan
                  <textarea
                    required
                    maxLength={1500}
                    className={field}
                    value={draft.outcome}
                    onChange={(e) => update({ outcome: e.target.value })}
                  />
                </label>
              </>
            ) : (
              <>
                <label className="block">
                  IKU
                  <select
                    className={field}
                    required
                    value={draft.ikuId}
                    disabled={draft.locked}
                    onChange={(e) => update({ ikuId: e.target.value })}
                  >
                    <option value="">Pilih IKU</option>
                    {list.map((i) => (
                      <option value={i.id} key={i.id}>
                        {i.code} — {i.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  Tim dan ketua
                  <select
                    className={field}
                    required
                    disabled={draft.locked}
                    value={draft.teamId}
                    onChange={(e) => update({ teamId: e.target.value })}
                  >
                    <option value="">Pilih tim</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} — {t.chief}
                      </option>
                    ))}
                  </select>
                </label>
                {draft.locked && (
                  <p className="text-xs text-amber-800">
                    IKU dan tim terkunci selama IKI digunakan kegiatan.
                  </p>
                )}
              </>
            )}
            <label className="block">
              {draft.kind === "IKU" ? "Indikator kinerja" : "IKI Ketua Tim"}
              <textarea
                required
                rows={3}
                maxLength={draft.kind === "IKU" ? 1500 : 500}
                className={field}
                value={draft.name}
                onChange={(e) => update({ name: e.target.value })}
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={secondary}
                disabled={busy}
                onClick={() => setDraft(null)}
              >
                Batal
              </button>
              <button className={primary} disabled={busy}>
                {busy ? "Menyimpan…" : "Simpan"}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
