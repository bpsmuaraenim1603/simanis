"use client";
import Tabs from "@/src/components/Tabs";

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
import IndicatorUpload from "./IndicatorUpload";
import Link from "next/link";
import toast from "react-hot-toast";
import {
  ANNUAL_INDICATORS,
  SAVE_EMPLOYEE,
  DELETE_EMPLOYEE,
  type EmployeeIki,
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
const text = (n: number) =>
  n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const date = (s: string) =>
  new Date(s).toLocaleDateString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const currentYear = () =>
  Number(
    new Intl.DateTimeFormat("en", {
      year: "numeric",
      timeZone: "Asia/Jakarta",
    }).format(new Date()),
  );
type Draft = {
  kind: "IKU" | "IKI" | "IKI Pegawai";
  id?: string;
  code: string;
  name: string;
  objective: string;
  outcome: string;
  target: string;
  pkTarget: string;
  unit: string;
  teamId: string;
  ikuId: string;
  ikiId: string;
  employeeId: string;
  locked: boolean;
};

function Progress({ item }: { item: Iku }) {
  if (item.percent === null)
    return <span className="text-xs text-slate-500">Belum ada kegiatan</span>;
  const reached = item.completed * 100 >= item.target * item.total;
  return (
    <div className="min-w-32 space-y-1">
      <div className="flex items-center justify-between gap-3">
        <b className={reached ? "text-emerald-700" : "text-blue-700"}>
          {text(item.percent)}%
        </b>
      </div>
      <div className="h-2 rounded-full bg-slate-200">
        <div
          style={{ width: item.percent + "%" }}
          className={
            "h-full rounded-full " +
            (reached ? "bg-emerald-600" : "bg-blue-600")
          }
        />
      </div>
      <div className="text-xs text-slate-600">Target {text(item.target)}%</div>
    </div>
  );
}
function percentage(activities: Activity[]) {
  if (!activities.length) return "—";
  return (
    text(
      (100 * activities.filter((a) => a.complete).length) / activities.length,
    ) + "%"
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
            <div
              className="grid gap-1 border-t py-2 sm:grid-cols-[2fr_1fr_1fr_1fr]"
              key={a.id}
            >
              <span>{a.name}</span>
              <span>Akhir {date(a.endDate)}</span>
              <span>
                {a.collected} / {a.target} sampel
              </span>
              <span
                className={
                  a.complete
                    ? "font-semibold text-emerald-700"
                    : "text-amber-800"
                }
              >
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
  const [tab, setTab] = useState<"IKU" | "IKI" | "IKI Pegawai">("IKU");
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
  const [saveEmployee] = useMutation(SAVE_EMPLOYEE);
  const [removeEmployee] = useMutation(DELETE_EMPLOYEE);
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
    fields
      .join(" ")
      .toLocaleLowerCase("id")
      .includes(search.trim().toLocaleLowerCase("id"));
  const matches = list.filter((i) =>
    find(i.code, i.name, i.objective, i.outcome),
  );
  const children = all.filter(
    ({ iku, iki }) =>
      (!parent || parent === iku.id) &&
      find(iku.code, iku.name, iki.name, iki.team, iki.chief),
  );
  const staffTab = tab === "IKI Pegawai";
  const supervisors = board?.supervisors ?? [];
  const editableParents = all.filter(({ iki }) => iki.editable);
  const employees = all.flatMap(({ iku, iki }) =>
    iki.employees.map((employee) => ({ iku, iki, employee })),
  );
  const rows: { iku: Iku; iki: Iki; employee?: EmployeeIki }[] = staffTab
    ? employees.filter(
        ({ iku, iki, employee }) =>
          (!parent || parent === iki.id) &&
          find(
            iku.code,
            iku.name,
            iki.name,
            iki.team,
            iki.chief,
            employee.name,
            employee.employee,
          ),
      )
    : children;
  function switchTab(next: "IKU" | "IKI" | "IKI Pegawai", id = "") {
    setTab(next);
    setParent(id);
    setExpanded("");
    setSearch("");
  }
  function edit(iku?: Iku, iki?: Iki, employee?: EmployeeIki) {
    setDraft({
      kind: tab,
      id: staffTab ? employee?.id : tab === "IKU" ? iku?.id : iki?.id,
      code: iku?.code ?? "",
      name:
        (staffTab ? employee?.name : tab === "IKU" ? iku?.name : iki?.name) ??
        "",
      objective: iku?.objective ?? "",
      outcome:
        (staffTab
          ? employee?.outcome
          : tab === "IKI"
            ? iki?.outcome
            : iku?.outcome) ?? "",
      target:
        tab === "IKU"
          ? iku
            ? String(iku.target)
            : ""
          : String((staffTab ? employee?.target : iki?.target) ?? 100),
      pkTarget: iku ? String(iku.pkTarget ?? iku.target) : "",
      unit: iku?.unit ?? "Persen",
      teamId: iki?.teamId ?? (teams.length === 1 ? teams[0].id : ""),
      ikuId: iku?.id ?? parent,
      ikiId:
        iki?.id ??
        (staffTab && editableParents.some((p) => p.iki.id === parent)
          ? parent
          : ""),
      employeeId: employee?.employeeId ?? "",
      locked: !!(iki?.activities.length || iki?.employees.length),
    });
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft || busy) return;
    const { kind, id, name, teamId, ikuId, objective, outcome, code, target } =
      draft;
    setBusy(true);
    try {
      if (kind === "IKU")
        await saveIku({
          variables: {
            input: {
              id,
              name,
              code,
              objective,
              outcome,
              target: Number(target),
              pkTarget: Number(draft.pkTarget),
              unit: draft.unit,
              year,
            },
          },
        });
      else if (kind === "IKI Pegawai")
        await saveEmployee({
          variables: {
            input: {
              id,
              name,
              outcome,
              target: Number(target),
              ikiId: draft.ikiId,
              employeeId: draft.employeeId,
            },
          },
        });
      else
        await saveIki({
          variables: {
            input: { id, name, teamId, ikuId, outcome, target: Number(target) },
          },
        });
      setDraft(null);
      switchTab(kind, parent ? (staffTab ? draft.ikiId : ikuId) : "");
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
      const mutate = staffTab
        ? removeEmployee
        : tab === "IKU"
          ? removeIku
          : removeIki;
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
  function actions(iku: Iku, iki?: Iki, employee?: EmployeeIki) {
    const item = iki ?? iku;
    const record = employee ?? item;
    const reason = iki
      ? [
          iki.activities.length && iki.activities.length + " kegiatan",
          iki.employees.length && iki.employees.length + " IKI Pegawai",
        ]
          .filter(Boolean)
          .join(" dan ")
      : iku.items.length + " IKI";
    const linked = employee
      ? false
      : iki
        ? iki.activities.length || iki.employees.length
        : iku.items.length;
    return item.editable ? (
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          disabled={busy}
          className={secondary}
          onClick={() => edit(iku, iki, employee)}
        >
          <Pencil size={14} />
          Edit
        </button>
        <button
          type="button"
          className={secondary + " text-red-700"}
          disabled={busy || !!linked}
          onClick={() => remove(record.id, record.name)}
          title={linked ? "Masih terhubung dengan " + reason : "Hapus"}
        >
          <Trash2 size={14} />
          Hapus
        </button>
        {!!linked && (
          <span className="block w-full text-xs text-slate-500">
            Terhubung ke {reason}
          </span>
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
  const count = tab === "IKU" ? matches.length : rows.length;
  const disabled = staffTab
    ? !editableParents.length || !supervisors.length
    : tab === "IKI" && (!list.length || !teams.length);
  return (
    <main className="mx-auto max-w-screen-2xl space-y-4 px-3 py-6 text-slate-800 sm:px-6">
      <header className="indicator-head flex items-center justify-between gap-3 rounded-xl page-title p-4 shadow-sm">
        <h1 className="text-xl font-bold">IKU dan IKI</h1>
        <div className="indicator-year" role="group" aria-label="Tahun indikator">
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
              new Set([
                year,
                ...Array.from({ length: 11 }, (_, i) => currentYear() - 5 + i),
              ]),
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
              <b>{employees.length} IKI Pegawai</b>
            </div>
            <p className="mt-2 text-sm text-slate-600">
              Capaian dihitung dari kegiatan yang dimulai pada {year} untuk
              setiap indikator. IKI Pegawai tersedia untuk kategori utama
              Pegawai Organik. Semua kegiatan yang diikuti di bawah IKI Ketua
              Tim terkait dihitung, termasuk saat menjadi Petugas. Kegiatan
              selesai jika waktu akhirnya sudah tercapai dan sampel selesai
              dicacah mencapai 100% target. Data diperbarui setiap menit.
            </p>
            {board.unlinked > 0 && (
              <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                {board.unlinked} kegiatan pada tim yang Anda kelola belum
                memiliki IKI dan belum dihitung.{" "}
                <Link
                  href="/admin?tab=kegiatan"
                  className="font-semibold underline"
                >
                  Lengkapi di Manajemen Tim
                </Link>
              </p>
            )}
          </section>
          <Tabs<"IKU" | "IKI" | "IKI Pegawai">
            tabs={[
              {key: "IKU", label: "IKU"},
              {key: "IKI", label: "IKI Ketua Tim"},
              {key: "IKI Pegawai", label: "IKI Pegawai"},
            ]}
            value={tab}
            onChange={(next) => switchTab(next)}
            disabled={busy}
          />
          <section className="overflow-hidden rounded-xl border bg-white shadow-sm">
            <div className="flex flex-wrap items-center gap-3 p-4">
              <label className="relative min-w-52 flex-1">
                <Search
                  size={16}
                  className="absolute left-3 top-3 text-slate-400"
                />
                <input
                  className={field + " pl-9"}
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={
                    tab === "IKU"
                      ? "Cari kode, indikator, tujuan, atau sasaran"
                      : staffTab
                        ? "Cari pegawai, IKI, tim, atau IKU"
                        : "Cari IKI, ketua, tim, atau IKU"
                  }
                  aria-label="Cari indikator"
                />
              </label>
              {staffTab && (
                <select
                  className={field + " max-w-xs"}
                  aria-label="Filter IKI Ketua Tim"
                  value={parent}
                  onChange={(e) => setParent(e.target.value)}
                >
                  <option value="">Semua IKI Ketua Tim</option>
                  {all.map(({ iku, iki }) => (
                    <option key={iki.id} value={iki.id}>
                      {iku.code} · {iki.team} — {iki.name}
                    </option>
                  ))}
                </select>
              )}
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
              <IndicatorUpload
                key={tab + year}
                level={tab}
                year={year}
                disabled={busy}
                canUpload={!disabled}
                refresh={async () => {
                  const result = await refetch({ year });
                  return result.data.annualIndicators;
                }}
                onSaved={() => switchTab(tab)}
              />
              <button
                className={primary}
                disabled={busy || disabled}
                onClick={() => edit()}
              >
                <Plus size={17} />
                Tambah {tab === "IKI" ? "IKI Ketua Tim" : tab}
              </button>
            </div>
            {disabled && (
              <p className="px-4 pb-4 text-sm text-amber-800">
                {staffTab
                  ? !editableParents.length
                    ? "Daftarkan IKI Ketua Tim pada tim yang Anda kelola terlebih dahulu."
                    : "Belum ada akun dengan kategori utama Pegawai Organik."
                  : !list.length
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
                      : staffTab
                        ? [
                            "IKU dan IKI Ketua Tim",
                            "IKI Pegawai",
                            "Pegawai dan tim",
                            "Kegiatan selesai",
                            "Aksi",
                          ]
                        : [
                            "IKU",
                            "IKI Ketua Tim",
                            "Tim dan ketua",
                            "Kegiatan selesai",
                            "IKI Pegawai",
                            "Aksi",
                          ]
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
                              <div className="font-bold text-blue-800">
                                {i.code}
                              </div>
                              {i.name}
                              <small className="block">
                                PK {text(i.pkTarget ?? i.target)}{" "}
                                {i.unit ?? "Persen"}
                              </small>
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
                    : rows.map(({ iku, iki, employee }) => {
                        const detail = employee
                          ? { ...iki, ...employee, chief: employee.employee }
                          : iki;
                        return (
                          <Fragment key={detail.id}>
                            <tr className="hover:bg-slate-50">
                              <td className="max-w-xs">
                                <b className="block text-blue-800">
                                  {iku.code}
                                </b>
                                {employee ? iki.name : iku.name}
                              </td>
                              <td className="max-w-sm">
                                {detail.name}
                                <small className="block">
                                  {detail.outcome || "Sasaran belum diisi"} ·
                                  Target {detail.target ?? 100}%
                                </small>
                              </td>
                              <td>
                                <b>{employee ? employee.employee : iki.team}</b>
                                <br />
                                {employee ? iki.team : iki.chief}
                              </td>
                              <td>
                                <button
                                  className={secondary}
                                  aria-expanded={expanded === detail.id}
                                  onClick={() => toggle(detail.id)}
                                  title={
                                    detail.activities.length
                                      ? "Lihat rincian kegiatan"
                                      : "Belum ada kegiatan"
                                  }
                                >
                                  {percentage(detail.activities)}
                                  <ChevronDown size={16} />
                                </button>
                              </td>
                              {!employee && (
                                <td>
                                  <button
                                    className={secondary}
                                    onClick={() =>
                                      switchTab("IKI Pegawai", iki.id)
                                    }
                                  >
                                    {iki.employees.length} IKI Pegawai
                                  </button>
                                </td>
                              )}
                              <td>{actions(iku, iki, employee)}</td>
                            </tr>
                            {expanded === detail.id && (
                              <tr className="bg-slate-50">
                                <td colSpan={employee ? 5 : 6}>
                                  <Details item={detail} />
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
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
                {draft.id ? "Edit" : "Tambah"}{" "}
                {draft.kind === "IKI" ? "IKI Ketua Tim" : draft.kind} · {year}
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
                    Target kegiatan selesai (%)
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
                  Target PK tahunan
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    className={field}
                    value={draft.pkTarget}
                    onChange={(e) => update({ pkTarget: e.target.value })}
                  />
                </label>
                <label className="block">
                  Satuan PK
                  <select
                    className={field}
                    value={draft.unit}
                    onChange={(e) => update({ unit: e.target.value })}
                  >
                    <option>Persen</option>
                    <option>Poin</option>
                  </select>
                </label>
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
            ) : draft.kind === "IKI Pegawai" ? (
              <>
                <label className="block">
                  IKI Ketua Tim
                  <select
                    className={field}
                    required
                    value={draft.ikiId}
                    onChange={(e) => update({ ikiId: e.target.value })}
                  >
                    <option value="">Pilih IKI Ketua Tim</option>
                    {editableParents.map(({ iku, iki }) => (
                      <option key={iki.id} value={iki.id}>
                        {iku.code} · {iki.team} · {iki.chief} — {iki.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  Pegawai
                  <select
                    className={field}
                    required
                    value={draft.employeeId}
                    onChange={(e) => update({ employeeId: e.target.value })}
                  >
                    <option value="">
                      Pilih pegawai dari kategori Pegawai Organik
                    </option>
                    {supervisors.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="text-xs text-slate-600">
                  Kegiatan mengikuti penugasan pegawai secara otomatis.
                  Perubahan pilihan akan menghitung ulang capaian.
                </p>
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
                    IKU dan tim terkunci saat IKI terhubung dengan kegiatan atau
                    IKI Pegawai.
                  </p>
                )}
              </>
            )}
            {draft.kind !== "IKU" && (
              <>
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
                <label className="block">
                  Target kegiatan selesai (%)
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="any"
                    required
                    className={field}
                    value={draft.target}
                    onChange={(e) => update({ target: e.target.value })}
                  />
                </label>
              </>
            )}
            <label className="block">
              {draft.kind === "IKU"
                ? "Indikator kinerja"
                : draft.kind === "IKI"
                  ? "IKI Ketua Tim"
                  : "IKI Pegawai"}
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
