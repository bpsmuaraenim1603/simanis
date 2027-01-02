"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useLazyQuery, useMutation, useQuery } from "@apollo/client";
import toast from "react-hot-toast";
import HUComboBox, { HUOption } from "@/src/components/HUCombobox";
import useUser from "@/src/hooks/useUser";
import { hasAnyRole } from "@/src/utils/roles";
import styles from "@/src/utils/style";
import { GET_ALL_USERS } from "@/src/graphql/actions/find-allusers.action";
import { GET_MONTHLY_STAFF_DOC_PREVIEW } from "@/src/graphql/actions/get-monthly-staff-doc-preview.action";
import { GENERATE_MONTHLY_STAFF_DOCS } from "@/src/graphql/actions/generate-monthly-staff-docs.action";
import { PPK_OPTIONS } from "@/src/graphql/actions/users.ppkOptions.gql";
import { GET_MONTHLY_ADMIN_DOC_RECAP_BY_USER_MONTH } from "@/src/graphql/actions/get-monthly-admin-doc-recap-by-user-month.action";
import { GET_MONTHLY_DOC_NUMBER_SUGGESTION } from "@/src/graphql/actions/get-monthly-doc-number-suggestion.action";

type PreviewRow = {
  subSurveyActivityId: string;
  activityName: string;
  startDate: string;
  endDate: string;
  eligible: boolean;
  spkEligible?: boolean;
  bastEligible?: boolean;
  includedSPK?: boolean;
  includedBAST?: boolean;
  spkMonth?: number;
  spkYear?: number;
  bastMonth?: number;
  bastYear?: number;
  totalDocs: number;
  totalHonor: number;
  unitCost: number;
  budgetCode?: string | null;
};

type EditableRow = PreviewRow & {
  editTotalDocs: number;
  editUnitCost: number;
  editTotalCost: number;
  unitName: string;
  editUnitName: string;
  included: boolean;
  includedSPK: boolean;
  includedBAST: boolean;
};

function toNumber(v: any) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function monthName(id: number) {
  const names = [
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
  ];
  return names[id - 1] ?? String(id);
}

type ExcelAttachment = { filename: string; base64: string };

function downloadExcel(file: ExcelAttachment) {
  const bytes = Uint8Array.from(atob(file.base64), (ch) => ch.charCodeAt(0));
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = file.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

export default function BastSpkPage() {
  const { user } = useUser();
  const canAccess = hasAnyRole(user, ["Superadmin", "Admin", "Keuangan"]);

  const { data: usersData, loading: usersLoading } = useQuery(GET_ALL_USERS);
  const { data: ppkData } = useQuery(PPK_OPTIONS);

  const users = usersData?.getUsers ?? [];

  const userOptions: HUOption[] = useMemo(() => {
    return users
      .filter((u: any) => !!u?.id)
      .map((u: any) => ({
        value: u.id,
        label: u.name,
        subLabel: u.email,
      }));
  }, [users]);

  const now = new Date();
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [petugasJobName, setPetugasJobName] = useState<string>("");
  const [petugasVillageName, setPetugasVillageName] = useState<string>("");
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [year, setYear] = useState<number>(now.getFullYear());

  const [spkDocDate, setSpkDocDate] = useState<string>(
    now.toISOString().slice(0, 10),
  );
  const [bastDocDate, setBastDocDate] = useState<string>(
    now.toISOString().slice(0, 10),
  );
  const [ppkName, setPpkName] = useState<string>("");
  const [ppkNip, setPpkNip] = useState<string>("");
  const [nomorSPK, setNomorSPK] = useState<string>("");
  const [nomorBAST, setNomorBAST] = useState<string>("");
  const [spkExcel, setSpkExcel] = useState<ExcelAttachment | null>(null);
  const [bastExcel, setBastExcel] = useState<ExcelAttachment | null>(null);
  const [spkUrl, setSpkUrl] = useState<string | null>(null);
  const [bastUrl, setBastUrl] = useState<string | null>(null);
  const [expiresAtInfo, setExpiresAtInfo] = useState<string>("");
  const [ppkUserId, setPpkUserId] = useState<string>("");

  const [rows, setRows] = useState<EditableRow[]>([]);

  const [loadPreview, { loading: previewLoading }] = useLazyQuery(
    GET_MONTHLY_STAFF_DOC_PREVIEW,
    {
      fetchPolicy: "no-cache",
      onCompleted: (res) => {
        const data: PreviewRow[] = res?.getMonthlyStaffDocPreview ?? [];
        const mapped: EditableRow[] = data.map((r) => {
          const editTotalDocs = toNumber(r.totalDocs);
          const editUnitCost = toNumber(r.unitCost);
          const editTotalCost = Number(
            (editTotalDocs * editUnitCost).toFixed(2),
          );
          return {
            ...r,
            editTotalDocs,
            editTotalCost,
            editUnitCost,
            editUnitName: "Dokumen",
            unitName: "Dokumen",
            included: r.eligible,
            includedSPK: !!r.spkEligible,
            includedBAST: !!r.bastEligible,
          };
        });
        setRows(mapped);
        if (mapped.length === 0) toast("Tidak ada kegiatan pada periode ini.");
      },
      onError: (e) => toast.error(e.message),
    },
  );

  const [generateDocs, { loading: genLoading }] = useMutation(
    GENERATE_MONTHLY_STAFF_DOCS,
    {
      fetchPolicy: "no-cache",
      onCompleted: (res) => {
        const out = res?.generateMonthlyStaffDocs;
        if (!out?.spkUrl && !out?.bastUrl) {
          return toast.error("URL dokumen tidak ditemukan.");
        }
        setNomorSPK(out?.nomorSPK ?? "");
        setNomorBAST(out?.nomorBAST ?? "");
        if (out?.expiresAt) {
          const dt = new Date(out.expiresAt);
          setExpiresAtInfo(dt.toLocaleString());
        } else {
          setExpiresAtInfo("");
        }
        setSpkExcel(out.spkExcel ?? null);
        setBastExcel(out.bastExcel ?? null);
        setSpkUrl(out?.spkUrl ?? null);
        setBastUrl(out?.bastUrl ?? null);
        toast.success("Dokumen berhasil dibuat.");
      },
      onError: (e) => toast.error(e.message),
    },
  );

  const [loadRecap] = useLazyQuery(GET_MONTHLY_ADMIN_DOC_RECAP_BY_USER_MONTH, {
    fetchPolicy: "no-cache",
    onCompleted: (res) => {
      const recap = res?.monthlyAdminDocRecapByUserMonth;

      if (!recap) {
        setPpkUserId("");
        setPpkName("");
        setPpkNip("");
        return;
      }

      const nextPpkId = recap.ppkUserId ?? recap.ppkUser?.id ?? "";
      setPpkUserId(nextPpkId);

      setPpkName(recap.ppkUser?.name ?? recap.ppkName ?? "");
      setPpkNip(recap.ppkUser?.nip ?? recap.ppkNip ?? "");

    },
    onError: () => {
      setPpkUserId("");
      setPpkName("");
      setPpkNip("");
    },
  });

  const [loadNumberSuggestion] = useLazyQuery(
    GET_MONTHLY_DOC_NUMBER_SUGGESTION,
    {
      fetchPolicy: "no-cache",
    },
  );

  const ppkOptions: HUOption[] = useMemo(() => {
    return (ppkData?.ppkOptions ?? []).map((p: any) => ({
      value: p.id,
      label: p.name,
      subLabel: p.nip ?? "-",
    }));
  }, [ppkData]);

  useEffect(() => {
    if (ppkUserId) return;
    const opts = (ppkData?.ppkOptions ?? []) as any[];
    if (!opts.length) return;
    const def = opts.find((x) => x?.isDefault) ?? opts[0];
    if (!def?.id) return;
    setPpkUserId(def.id);
    setPpkName(def.name ?? "");
    setPpkNip(def.nip ?? "");
  }, [ppkData, ppkUserId]);

  const selectedUser = useMemo(() => {
    if (!selectedUserId) return null;
    return users.find((u: any) => u.id === selectedUserId) ?? null;
  }, [selectedUserId, users]);

  const eligibleCount = useMemo(
    () => rows.filter((r) => r.spkEligible || r.bastEligible).length,
    [rows],
  );

  useEffect(() => {
    if (!selectedUser) {
      setPetugasJobName("");
      setPetugasVillageName("");
      return;
    }
    setPetugasJobName(selectedUser.job_name ?? "");
    setPetugasVillageName(selectedUser.village?.name ?? "");
  }, [selectedUser]);

  useEffect(() => {
    setRows([]);
    setNomorSPK("");
    setNomorBAST("");
  }, [selectedUserId, month, year]);

  useEffect(() => {
    setSpkUrl(null);
    setBastUrl(null);
    setSpkExcel(null);
    setBastExcel(null);
    setExpiresAtInfo("");
  }, [selectedUserId, month, year, rows, spkDocDate, bastDocDate,
      ppkUserId, ppkName, ppkNip, petugasJobName, petugasVillageName]);

  useEffect(() => {
    if (!selectedUserId) return;

    loadRecap({ variables: { userId: selectedUserId, year, month } });
    let active = true;
    loadNumberSuggestion({ variables: { userId: selectedUserId, year, month } })
      .then(({ data }) => {
        if (!active) return;
        const suggestion = data?.monthlyDocNumberSuggestion;
        setNomorSPK(suggestion?.nomorSPK ?? "");
        setNomorBAST(suggestion?.nomorBAST ?? "");
      }).catch(() => { /* Nomor tetap kosong bila permintaan gagal. */ });
    return () => { active = false; };
  }, [selectedUserId, year, month, loadRecap, loadNumberSuggestion]);

  const onRecalcRow = (idx: number, next: Partial<EditableRow>) => {
    setRows((prev) => {
      const clone = [...prev];
      const cur = clone[idx];
      const merged = { ...cur, ...next };

      const td = toNumber(merged.editTotalDocs);
      const uc = toNumber(merged.editUnitCost);
      merged.editTotalCost = Number((td * uc).toFixed(2));

      clone[idx] = merged;
      return clone;
    });
  };

  if (!canAccess) {
    return (
      <div className="p-6">
        <h1 className="text-2xl font-bold">BAST & SPK</h1>
        <p className="mt-2 text-red-600">Akses ditolak.</p>
      </div>
    );
  }

  return (
    <fieldset disabled={genLoading} className="min-w-0 p-6 space-y-6">
      <div className="page-title p-4">
        <h1 className="text-2xl font-bold">BAST & SPK</h1>
        <p className="text-gray-600 mt-1">
          Preview kegiatan bulanan petugas. SPK dan BAST dapat berisi kegiatan
          yang berbeda sesuai bulan penyerahan masing-masing.
        </p>
        {expiresAtInfo ? (
          <p className="text-xs text-gray-500 mt-1">
            Tautan Word berlaku hingga {expiresAtInfo}
          </p>
        ) : null}
      </div>

      {/* FILTER */}
      <div className="bg-white rounded-lg border p-4 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-semibold mb-1">Petugas</label>
            <HUComboBox
              value={selectedUserId}
              onValueChange={setSelectedUserId}
              options={userOptions}
              placeholder={usersLoading ? "Memuat..." : "Pilih petugas"}
            />
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">Bulan</label>
            <select
              className="w-full rounded-md border px-3 py-2 bg-white"
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
            >
              {Array.from({ length: 12 }).map((_, i) => (
                <option key={i + 1} value={i + 1}>
                  {monthName(i + 1)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">
              Nama Pekerjaan (Petugas)
            </label>
            <input
              className="w-full rounded-md border px-3 py-2 bg-white"
              value={petugasJobName}
              onChange={(e) => setPetugasJobName(e.target.value)}
              placeholder="Contoh: PPL / Mitra Statistik / dll"
              disabled={!selectedUserId}
            />
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">
              Nama Desa (Petugas)
            </label>
            <input
              className="w-full rounded-md border px-3 py-2 bg-white"
              value={petugasVillageName}
              onChange={(e) => setPetugasVillageName(e.target.value)}
              placeholder="Contoh: Desa Mulyaguna"
              disabled={!selectedUserId}
            />
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">Tahun</label>
            <input
              className="w-full rounded-md border px-3 py-2 bg-white"
              type="number"
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
            />
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">
              Tanggal Dokumen SPK
            </label>
            <input
              className="w-full rounded-md border px-3 py-2 bg-white"
              type="date"
              value={spkDocDate}
              onChange={(e) => setSpkDocDate(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">
              Tanggal Dokumen BAST
            </label>
            <input
              className="w-full rounded-md border px-3 py-2 bg-white"
              type="date"
              value={bastDocDate}
              onChange={(e) => setBastDocDate(e.target.value)}
            />
          </div>

          <div>
            <label className="text-sm font-semibold">PPK</label>
            <HUComboBox
              value={ppkUserId || null}
              onValueChange={(v) => {
                const id = (v ?? "") as string;
                setPpkUserId(id);

                const picked = (ppkData?.ppkOptions ?? []).find(
                  (x: any) => x.id === id,
                );
                setPpkName(picked?.name ?? "");
                setPpkNip(picked?.nip ?? "");
              }}
              options={ppkOptions}
              placeholder="-- Pilih PPK --"
            />
          </div>

          <div className="md:col-span-2 xl:col-span-3 rounded-md border bg-gray-50 px-3 py-2 text-sm text-gray-700">
            Format nomor otomatis tampil setelah petugas dan bulan dipilih.
            {nomorSPK || nomorBAST ? (
              <div className="mt-1 text-xs text-gray-600">
                SPK: <b>{nomorSPK || "-"}</b> | BAST: <b>{nomorBAST || "-"}</b>
              </div>
            ) : null}
          </div>
          
          <div>
            <label className="block text-sm font-semibold mb-1">Nomor SPK</label>
            <input
              className="w-full rounded-md border px-3 py-2 bg-white"
              value={nomorSPK}
              readOnly
              placeholder="Nomor SPK otomatis"
              disabled={!selectedUserId}
            />
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">Nomor BAST</label>
            <input
              className="w-full rounded-md border px-3 py-2 bg-white"
              value={nomorBAST}
              readOnly
              placeholder="Nomor BAST otomatis"
              disabled={!selectedUserId}
            />
          </div>
        </div>

        <div className="flex gap-3 justify-end">
          <button
            className={`${styles.button} !w-auto`}
            onClick={() => {
              if (!selectedUserId) return toast.error("Pilih petugas dulu.");
              loadPreview({
                variables: { userId: selectedUserId, month, year },
              });
            }}
            disabled={previewLoading}
          >
            {previewLoading ? "Memuat..." : "Tampilkan Kegiatan"}
          </button>
        </div>

        {selectedUser && (
          <div className="text-sm text-gray-700">
            Petugas: <span className="font-semibold">{selectedUser.name}</span>{" "}
            | Periode:{" "}
            <span className="font-semibold">
              {monthName(month)} {year}
            </span>{" "}
            | Kegiatan bisa dicetak:{" "}
            <span className="font-semibold">{eligibleCount}</span>
          </div>
        )}
      </div>

      {/* TABEL PREVIEW */}
      <div className="bg-white rounded-lg border p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-bold">Preview Kegiatan</h2>
          <span className="text-sm text-gray-600">
            SPK dan BAST tersedia mulai pukul 00.00 WIB pada tanggal 1 setelah
            bulan penyerahan masing-masing berakhir. Jika kegiatan masih
            berlangsung, BAST menunggu waktu selesai kegiatan.
          </span>
        </div>

        <div className="overflow-auto">
          <table className="min-w-[1100px] w-full text-sm border">
            <thead className="bg-gray-50">
              <tr>
                <th className="border p-2 text-left">Kegiatan</th>
                <th className="border p-2">Start</th>
                <th className="border p-2">End</th>
                <th className="border p-2">Status SPK</th>
                <th className="border p-2">Status BAST</th>
                <th className="border p-2">Satuan</th>
                <th className="border p-2">Jumlah Satuan</th>
                <th className="border p-2">Harga Satuan Pekerjaan</th>
                <th className="border p-2">Total Honor</th>
                <th className="border p-2">Kode Beban</th>
                <th className="border p-2">Masuk SPK</th>
                <th className="border p-2">Masuk BAST</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td
                    className="border p-3 text-center text-gray-600"
                    colSpan={12}
                  >
                    Belum ada data. Klik “Tampilkan Kegiatan”.
                  </td>
                </tr>
              ) : (
                rows.map((r, idx) => {
                  const disabled = !(r.spkEligible || r.bastEligible);
                  return (
                    <tr
                      key={r.subSurveyActivityId}
                      className={disabled ? "opacity-60" : ""}
                    >
                      <td className="border p-2">{r.activityName}</td>
                      <td className="border p-2 text-center">
                        {String(r.startDate).slice(0, 10)}
                      </td>
                      <td className="border p-2 text-center">
                        {String(r.endDate).slice(0, 10)}
                      </td>
                      <td className="border p-2 text-center">
                        <span
                          className={`px-2 py-1 rounded text-xs ${r.spkEligible ? "bg-green-100 text-green-700" : "bg-yellow-100 text-yellow-800"}`}
                        >
                          {r.spkEligible ? "Bisa" : "Tidak"}
                        </span>
                      </td>
                      <td className="border p-2 text-center">
                        <span
                          className={`px-2 py-1 rounded text-xs ${r.bastEligible ? "bg-green-100 text-green-700" : "bg-yellow-100 text-yellow-800"}`}
                        >
                          {r.bastEligible ? "Bisa" : "Tidak"}
                        </span>
                      </td>
                      <td className="border p-2">
                        <input
                          className="w-28 border rounded px-2 py-1 bg-white"
                          disabled={disabled}
                          value={r.editUnitName}
                          onChange={(e) =>
                            onRecalcRow(idx, { editUnitName: e.target.value })
                          }
                          placeholder="Dokumen/Segmen/Petugas"
                        />
                      </td>
                      <td className="border p-2 text-center">
                        <input
                          className="w-24 border rounded px-2 py-1 bg-white text-right"
                          type="number"
                          disabled={disabled}
                          value={r.editTotalDocs}
                          onChange={(e) =>
                            onRecalcRow(idx, {
                              editTotalDocs: toNumber(e.target.value),
                            })
                          }
                        />
                      </td>
                      <td className="border p-2 text-right">
                        <input
                          className="w-24 border rounded px-2 py-1 bg-white text-left"
                          type="number"
                          disabled={disabled}
                          value={r.editUnitCost}
                          readOnly
                          title="Honor satuan mengikuti pengaturan kegiatan"
                        />
                      </td>
                      <td className="border p-2 text-right">
                        {toNumber(r.editTotalCost).toLocaleString("id-ID")}
                      </td>
                      <td className="border p-2">
                        {r.budgetCode ? String(r.budgetCode) : "-"}
                      </td>
                      <td className="border p-2 text-center">
                        <input
                          type="checkbox"
                          disabled={!r.spkEligible}
                          checked={!!r.includedSPK}
                          onChange={(e) =>
                            setRows((prev) => {
                              const clone = [...prev];
                              clone[idx] = {
                                ...clone[idx],
                                includedSPK: e.target.checked,
                                included: e.target.checked || clone[idx].includedBAST,
                              };
                              return clone;
                            })
                          }
                        />
                      </td>
                      <td className="border p-2 text-center">
                        <input
                          type="checkbox"
                          disabled={!r.bastEligible}
                          checked={!!r.includedBAST}
                          onChange={(e) =>
                            setRows((prev) => {
                              const clone = [...prev];
                              clone[idx] = {
                                ...clone[idx],
                                includedBAST: e.target.checked,
                                included: clone[idx].includedSPK || e.target.checked,
                              };
                              return clone;
                            })
                          }
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-col gap-3 items-end">
          <button
            className={`${styles.button} !w-auto`}
            disabled={genLoading || previewLoading || !selectedUserId || eligibleCount === 0}
            onClick={() => {
              if (!selectedUserId) return toast.error("Pilih petugas dulu.");
              if (!ppkUserId.trim()) return toast.error("PPK wajib dipilih.");
              if (!spkDocDate)
                return toast.error("Tanggal dokumen SPK wajib diisi.");
              if (!bastDocDate)
                return toast.error("Tanggal dokumen BAST wajib diisi.");
              if (!petugasJobName.trim())
                return toast.error("Nama pekerjaan petugas wajib diisi.");
              if (!petugasVillageName.trim())
                return toast.error("Nama desa petugas wajib diisi.");

              const payloadRows = rows
                .filter((r) => (r.includedSPK && r.spkEligible) || (r.includedBAST && r.bastEligible))
                .map((r) => ({
                  subSurveyActivityId: r.subSurveyActivityId,
                  unitName: (r.editUnitName || "Dokumen").trim() || "Dokumen",
                  totalDocs: toNumber(r.editTotalDocs),
                  included: !!r.included,
                  includedSPK: !!r.includedSPK,
                  includedBAST: !!r.includedBAST,
                }));

              if (!payloadRows.length) return toast.error("Pilih kegiatan SPK atau BAST.");
              setSpkUrl(null);
              setBastUrl(null);
              setSpkExcel(null);
              setBastExcel(null);
              setExpiresAtInfo("");

              generateDocs({
                variables: {
                  input: {
                    userId: selectedUserId,
                    month,
                    year,
                    ppkUserId,
                    ppkName,
                    ppkNip,
                    nomorSPK: nomorSPK.trim(),
                    nomorBAST: nomorBAST.trim(),
                    spkDocDate: new Date(spkDocDate),
                    bastDocDate: new Date(bastDocDate),
                    pekerjaanPetugas: petugasJobName,
                    desaTinggalPetugas: petugasVillageName,
                    rows: payloadRows,
                  },
                },
              });
            }}
          >
            {genLoading ? "Membuat Dokumen..." : "Buat dokumen dan lampiran"}
          </button>

          <div className="grid w-full sm:w-auto gap-2 sm:grid-cols-2">
            {[
              { kind: "SPK", url: spkUrl, excel: spkExcel },
              { kind: "BAST", url: bastUrl, excel: bastExcel },
            ].map(({ kind, url, excel }) => (
              <React.Fragment key={kind}>
                <button
                  type="button"
                  className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50"
                  disabled={!url || genLoading}
                  onClick={() => url && window.open(url, "_blank", "noopener")}
                >
                  Unduh {kind} (Word)
                </button>
                <button
                  type="button"
                  className="rounded bg-emerald-700 px-4 py-2 text-white disabled:opacity-50"
                  disabled={!excel || genLoading}
                  onClick={() => excel && downloadExcel(excel)}
                >
                  Unduh lampiran {kind} (Excel)
                </button>
              </React.Fragment>
            ))}
          </div>
        </div>

        {expiresAtInfo && (
          <p className="mt-2 text-sm text-gray-600">
            Unduh Excel sebelum berpindah halaman atau periode. Tautan Word berlaku hingga{" "}
            <b>{expiresAtInfo}</b>
          </p>
        )}

        {eligibleCount === 0 && rows.length > 0 && (
          <p className="mt-3 text-sm text-yellow-700">
            Belum ada kegiatan yang bisa dicetak pada periode ini.
            Klik Tampilkan Kegiatan untuk memperbarui status cetak.
          </p>
        )}
      </div>
    </fieldset>
  );
}
