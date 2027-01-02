"use client";

import React, { useMemo, useState } from "react";
import { useQuery } from "@apollo/client";
import { GET_MONTHLY_ACTIVITY_STAFF_USAGE } from "@/src/graphql/actions/get-monthly-activity-staff-usage.action";
import { useRouter } from "next/navigation";

type StaffUser = { id: string; name?: string; email?: string };

type StaffUsageRow = {
  month: string;
  subSurveyActivityId: string;
  subSurveyName: string;
  subSurveySlug?: string;
  surveyActivitySlug?: string;
  startDate: string;
  endDate: string;
  staffCount: number;
  staffUsers?: StaffUser[];
};

const fmtID = new Intl.NumberFormat("id-ID");

function monthLabel(yyyyMM: string) {
  const [y, m] = yyyyMM.split("-").map(Number);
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
  return `${names[(m ?? 1) - 1]} ${y}`;
}

function formatDateShort(iso: string) {
  const d = new Date(iso);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yy = d.getFullYear();
  return `${dd}/${mm}/${yy}`;
}

export default function MonthlyStaffUsageWidget({
  year: selectedYear,
}: {
  year: number;
}) {
  const now = new Date(Date.now() + 7 * 3600000);
  const [month, setMonth] = useState(() =>
    selectedYear === now.getUTCFullYear() ? now.getUTCMonth() + 1 : 1,
  );
  const selectedMonthKey = selectedYear + "-" + String(month).padStart(2, "0");
  const router = useRouter();
  const { data, loading, error } = useQuery(GET_MONTHLY_ACTIVITY_STAFF_USAGE, {
    variables: { year: selectedYear, month },
    fetchPolicy: "cache-and-network",
  });
  const rows: StaffUsageRow[] = (data?.getMonthlyActivityStaffUsage ??
    []) as StaffUsageRow[];

  const rowsThisMonth = useMemo(() => {
    return rows
      .filter((r) => !r?.month || r?.month === selectedMonthKey)
      .sort(
        (a, b) =>
          new Date(a.startDate).getTime() - new Date(b.startDate).getTime(),
      );
  }, [rows, selectedMonthKey]);

  const summary = useMemo(() => {
    const uniq = new Map<string, StaffUser>();
    for (const r of rowsThisMonth) {
      for (const u of r.staffUsers ?? []) {
        if (!u?.id) continue;
        if (!uniq.has(u.id)) uniq.set(u.id, u);
      }
    }
    return {
      totalActivities: rowsThisMonth.length,
      totalUniqueStaff: uniq.size,
    };
  }, [rowsThisMonth]);

  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const toggle = (id: string) => setExpanded((p) => ({ ...p, [id]: !p[id] }));

  return (
    <section className="kp-intro kp-active">
      <div className="kp-line">
        <h2>Kegiatan dan petugas aktif</h2>
        <select
          aria-label="Bulan aktif"
          value={month}
          onChange={(e) => setMonth(Number(e.target.value))}
        >
          {Array.from({ length: 12 }, (_, k) => (
            <option key={k} value={k + 1}>
              {monthLabel(selectedYear + "-" + (k + 1))}
            </option>
          ))}
        </select>
      </div>
      <div className="kp-metrics">
        <div>
          Kegiatan aktif
          <b>{loading || error ? "—" : summary.totalActivities}</b>
        </div>
        <div>
          Petugas aktif
          <b>{loading || error ? "—" : summary.totalUniqueStaff}</b>
        </div>
      </div>
      {loading && <small>Memuat kegiatan aktif…</small>}
      {error && <p role="alert">Daftar petugas aktif belum dapat dimuat.</p>}
      {!loading && !error && !rowsThisMonth.length && (
        <small>Belum ada kegiatan aktif bulan ini.</small>
      )}
      {rowsThisMonth.length > 0 && (
        <details>
          <summary>Lihat kegiatan dan petugas bulan ini</summary>
          {rowsThisMonth.map((r, i) => (
            <details className="kp-group" key={r.subSurveyActivityId ?? i}>
              <summary>
                {r.subSurveyName} ·{" "}
                {fmtID.format(r.staffCount ?? r.staffUsers?.length ?? 0)}{" "}
                petugas
              </summary>
              <small>
                {formatDateShort(r.startDate)} – {formatDateShort(r.endDate)}
              </small>
              <p>
                {(r.staffUsers ?? [])
                  .map((u) => u.name || "Tanpa nama")
                  .sort((a, b) => a.localeCompare(b, "id"))
                  .join(", ") || "Belum ada petugas."}
              </p>
              {r.surveyActivitySlug && r.subSurveySlug && (
                <button
                  type="button"
                  className="kp-read"
                  onClick={() =>
                    router.push(
                      `/progress/${r.surveyActivitySlug}?sub=${r.subSurveySlug}`,
                    )
                  }
                >
                  Buka progres
                </button>
              )}
            </details>
          ))}
        </details>
      )}
    </section>
  );
}
