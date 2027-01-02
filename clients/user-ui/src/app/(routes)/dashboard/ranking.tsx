import { useState } from "react";
export type Participant = {
  id: string;
  name: string;
  partner: boolean;
  worker: boolean;
  reviewer: boolean;
  target: number;
  done: number;
  approved: number;
  supervised: number;
  submitted: number;
  checked: number;
  duration: number | null;
  finished: string | null;
};
export type Work = {
  id: string;
  name: string;
  start: string;
  end: string;
  target: number;
  done: number;
  approved: number;
  complete: boolean;
  participants: Participant[];
  quarter: number;
  year: number;
};
export const fmt = (n: number | null | undefined) =>
  n == null ? "—" : n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
export const pct = (n?: number | null, d?: number | null) =>
  n == null || !d ? "—" : fmt((100 * n) / d) + "%";
export const date = (s: string, time = false) =>
  new Date(s).toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(time ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
export function Bar({ n, d }: { n: number; d: number }) {
  return (
    <div className="kp-bar" aria-hidden>
      <i
        style={{
          width: Math.min(100, d ? (100 * n) / d : 0) + "%",
          background: d && n >= d ? "#059669" : "#3b82f6",
        }}
      />
    </div>
  );
}
export function Rank({ people }: { people: Participant[] }) {
  const [by, setBy] = useState("done"),
    [group, setGroup] = useState("all");
  const score = (p: Participant) =>
    by === "duration"
      ? p.duration == null
        ? null
        : -p.duration
      : by === "checked"
        ? p.reviewer
          ? p.checked
          : null
        : !p.worker
          ? null
          : by === "percent"
            ? p.target
              ? p.done / p.target
              : null
            : p.done;
  const sorted = people
    .filter((p) => group === "all" || (group === "partner") === p.partner)
    .map((p) => ({ p, value: score(p) }))
    .sort(
      (a, b) =>
        (b.value ?? -Infinity) - (a.value ?? -Infinity) ||
        a.p.name.localeCompare(b.p.name, "id"),
    );
  let rank = 0;
  return (
    <div className="kp-rank">
      <div className="kp-line">
        <strong>Peringkat peserta</strong>
        <select
          aria-label="Kategori peserta"
          value={group}
          onChange={(e) => setGroup(e.target.value)}
        >
          <option value="all">Semua peserta</option>
          <option value="staff">Pegawai</option>
          <option value="partner">Mitra</option>
        </select>
        <select
          aria-label="Urutkan peserta"
          value={by}
          onChange={(e) => setBy(e.target.value)}
        >
          <option value="done">Terbanyak dicacah</option>
          <option value="duration">Tercepat selesai</option>
          <option value="percent">Capaian tertinggi</option>
          <option value="checked">
            Terbanyak disetujui di bawah pengawasan
          </option>
        </select>
      </div>
      <small>
        {by === "duration"
          ? "Hanya petugas yang memenuhi target dengan waktu pencacahan lengkap. Durasi dihitung sejak kegiatan dimulai hingga pencatatan lokasi terakhir (WIB)."
          : by === "checked"
            ? "Berdasarkan sampel berstatus disetujui di blok pengawasan. Angka ini tidak menunjukkan siapa yang menekan tombol persetujuan."
            : "Blok orang yang sama digabung. Hasil pengawasan tidak dijumlahkan sebagai hasil pencacahan."}
      </small>
      {!sorted.length && <p>Belum ada peserta dalam kategori ini.</p>}
      {sorted.map(({ p, value }, idx) => {
        if (idx === 0 || value !== sorted[idx - 1].value) rank = idx + 1;
        return (
          <div key={p.id} className="kp-person">
            <b className="kp-place">{value == null ? "—" : rank}</b>
            <div>
              <b>{p.name}</b>
              <small>
                {p.partner ? "Mitra" : "Pegawai"} ·{" "}
                {[p.worker && "Petugas", p.reviewer && "Pengawas"]
                  .filter(Boolean)
                  .join(" & ")}
              </small>
            </div>
            <div>
              {p.worker && (
                <>
                  <b>
                    {p.done} / {p.target} sampel · {pct(p.done, p.target)}
                  </b>
                  <Bar n={p.done} d={p.target} />
                  <small>{p.approved} disetujui</small>
                </>
              )}
              {p.reviewer && (
                <>
                  <Bar n={p.submitted} d={p.supervised} />
                  <small>
                    Pengawasan · {p.submitted}/{p.supervised} dicacah ·{" "}
                    {p.checked} disetujui
                  </small>
                </>
              )}
            </div>
            <div>
              {p.finished && p.duration != null ? (
                <>
                  <b>
                    {Math.floor(p.duration / 3600000)} jam{" "}
                    {Math.floor(p.duration / 60000) % 60} mnt
                  </b>
                  <small>{date(p.finished, true)} WIB</small>
                </>
              ) : (
                <small>{p.worker ? "Waktu selesai belum tersedia" : "—"}</small>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
export function WorkCard({
  a,
  team,
  indicator,
  employees,
}: {
  a: Work;
  team: string;
  indicator: string;
  employees: { id: string; employee: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const percent = (v: number) =>
    a.target > 0 ? Math.min(100, (100 * v) / a.target) : 0;
  const accepted = percent(a.approved),
    collected = percent(a.done);
  const status = a.complete
    ? "Selesai"
    : !a.target
      ? "Tanpa target"
      : a.done >= a.target
        ? "Menunggu akhir kegiatan"
        : a.target - a.done + " tersisa";
  const note =
    a.approved +
    " disetujui, " +
    (a.done - a.approved) +
    " dicacah belum disetujui, " +
    Math.max(0, a.target - a.done) +
    " tersisa";
  return (
    <details
      className="kp-work"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary title={a.name + " · " + note}>
        <b className="kp-taskname">{a.name}</b>
        <b className="kp-number">{pct(a.done, a.target)}</b>
        <span className="kp-stack" role="img" aria-label={note}>
          <i style={{ width: accepted + "%" }} />
          <i style={{ width: collected - accepted + "%" }} />
        </span>
        <small>
          {fmt(a.done)} / {fmt(a.target)} sampel
        </small>
        <small>{status}</small>
      </summary>
      {open && (
        <div className="kp-more">
          <strong>{a.name}</strong>
          <small>
            {date(a.start)} – {date(a.end)} · {a.participants.length} peserta
          </small>
          <small>
            {team} · {indicator}
          </small>
          <p>{note}</p>
          {indicator && (
            <details className="kp-sub">
              <summary>IKI Pegawai terkait ({employees.length})</summary>
              {employees.map((e) => (
                <p key={e.id}>
                  <b>{e.employee}</b> · {e.name}
                </p>
              ))}
              {!employees.length && (
                <p>
                  Belum ada IKI Pegawai yang cocok dengan peserta dan IKI Ketua
                  Tim ini.
                </p>
              )}
            </details>
          )}
          <WorkDetail a={a} />
        </div>
      )}
    </details>
  );
}
function WorkDetail({ a }: { a: Work }) {
  const workers = a.participants.filter((p) => p.worker && p.target > 0);
  const most = Math.max(0, ...a.participants.map((p) => p.done));
  const shortest = Math.min(
    Infinity,
    ...workers.map((p) => p.duration ?? Infinity),
  );
  const names = (people: Participant[]) => people.map((p) => p.name).join(", ");
  const avg = workers.length
    ? workers.reduce((n, p) => n + p.done / p.target, 0) / workers.length
    : null;
  return (
    <>
      <p>
        {a.approved} disetujui · Rata-rata capaian petugas {pct(avg, 1)}
      </p>
      <div className="kp-highlights">
        <div>
          Terbanyak dicacah
          <b>
            {most
              ? names(a.participants.filter((p) => p.done === most)) +
                " · " +
                most
              : "—"}
          </b>
        </div>
        <div>
          Tercepat mencapai target
          <b>
            {Number.isFinite(shortest)
              ? names(workers.filter((p) => p.duration === shortest))
              : "—"}
          </b>
        </div>
      </div>
      <Rank people={a.participants} />
    </>
  );
}
