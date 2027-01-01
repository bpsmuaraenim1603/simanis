"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { gql, useApolloClient } from "@apollo/client";
import {
  Block,
  Job,
  Vault,
  blocks,
  profiles,
  unlock,
  jobs,
  enqueue,
  picture,
  settle,
  forget,
} from "@/src/utils/fieldVault";
import { send } from "@/src/utils/fieldApi";
import { compressSamplePhoto } from "@/src/utils/compressSamplePhoto";
import { ensurePhotoIsToday } from "@/src/utils/fieldPhoto";
import ThemePicker from "@/src/components/ThemePicker";
import { action, control, useOnline } from "@/src/components/OfflinePanel";

const WHO = gql`
  query FieldIdentity {
    getLoggedInUser {
      user {
        id
      }
    }
  }
`;
const warn =
  "rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900";
const card = "rounded-xl border bg-white p-4 space-y-3";
const keyOf = (b: Block) => b.role + ":" + b.id;
const message = (e: any) =>
  e?.name === "QuotaExceededError"
    ? "Ruang perangkat penuh. Isian belum tersimpan."
    : e?.name === "ConstraintError"
      ? "Sampel sudah ada dalam antrean."
      : (e?.message ?? "Penyimpanan tidak tersedia.");
const localDate = (s: string) => new Date(s).toLocaleDateString("sv-SE");
const writable = (b: Block) =>
  b.role === "Petugas" &&
  b.status !== "SELESAI" &&
  localDate(b.start) <= localDate(new Date().toISOString()) &&
  localDate(b.end) >= localDate(new Date().toISOString());
const itemOf = (job: Job) =>
  job.input.updateSamples?.[0] ?? job.input.createSamples?.[0];

export default function FieldDesk() {
  const online = useOnline(),
    client = useApolloClient();
  const [checking,setChecking]=useState(true);
  const [accounts, setAccounts] = useState<string[]>([]),
    [account, setAccount] = useState(""),
    [pin, setPin] = useState("");
  const [vault, setVault] = useState<Vault>(),
    [saved, setSaved] = useState<Block[]>([]),
    [queue, setQueue] = useState<Job[]>([]);
  const [selected, select] = useState(""),
    [draft, edit] = useState<any>(),
    [note, notify] = useState(""),
    [error, report] = useState("");
  const [busy, wait] = useState(false),
    [sending, setSending] = useState(false),
    [latest, setLatest] = useState("");
  const lock = useRef(false),
    session = useRef<Vault | undefined>(undefined),
    attempt = useRef(0),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const block = saved.find((b) => keyOf(b) === selected);
  const reload = useCallback(async (v: Vault) => {
    const [bb, jj] = await Promise.all([blocks(v), jobs(v)]);
    if (session.current === v) {
      setSaved(bb);
      setQueue(jj);
    }
  }, []);
  useEffect(() => {
    profiles()
      .then((a) => {
        setAccounts(a);
        setAccount(a[0] ?? "");
      })
      .catch(() => report("Peramban tidak mengizinkan penyimpanan lokal.")).finally(()=>setChecking(false));
    const leave = () => {
      session.current = undefined;
      clearTimeout(timer.current);
      setVault(undefined);
      setQueue([]);
      setSaved([]);
      edit(undefined);
      setPin("");
      select("");
      notify("");
      report("");
    };
    window.addEventListener("pagehide", leave);
    return () => {
      session.current = undefined;
      clearTimeout(timer.current);
      window.removeEventListener("pagehide", leave);
    };
  }, []);
  async function enter() {
    wait(true);
    report("");
    try {
      const v = await unlock(account, pin);
      session.current = v;
      await reload(v);
      setVault(v);
    } catch (e) {
      report(message(e));
    } finally {
      wait(false);
      setPin("");
    }
  }
  const flush = useCallback(
    async (v: Vault) => {
      if (lock.current || !navigator.onLine || session.current !== v) return;
      lock.current = true;
      clearTimeout(timer.current);
      setSending(true);
      setLatest("");
      let transient = false,
        wrongAccount = false;
      try {
        const pending = (await jobs(v)).filter((j) => !j.error);
        if (!pending.length) return;
        const auth = await client.query({
          query: WHO,
          fetchPolicy: "no-cache",
          context: { fetchOptions: { signal: AbortSignal.timeout(15000) } },
        });
        if (auth.data?.getLoggedInUser?.user?.id !== v.owner) {
          wrongAccount = true;
          setLatest(
            "Masuk online dengan akun pemilik blok untuk mengirim antrean.",
          );
          return;
        }
        for (const job of pending) {
          if (session.current !== v || !navigator.onLine) break;
          const photo = await picture(v, job);
          let result;
          try {
            result = await send(
              client,
              v.owner,
              job.activityId,
              job.expected,
              job.input,
              photo,
            );
          } catch (e: any) {
            const reason = e?.graphQLErrors?.[0]?.message;
            if (
              !reason ||
              /unauth|token|sesi|database|emaxconn|timeout|internal server|connection|ECONN/i.test(
                reason,
              )
            )
              throw e;
            await settle(
              v,
              job,
              /prisma|invocation|Unknown argument/i.test(reason)
                ? "Data atau penugasan tidak lagi sesuai. Periksa saat online."
                : reason.slice(0, 200),
            );
            if (session.current === v)
              setQueue((rows) =>
                rows.map((r) =>
                  r.id === job.id ? { ...r, error: "Perlu diperiksa" } : r,
                ),
              );
            continue;
          }
          await settle(v, job, null, {
            ...result,
            photoPath: !!result.photoPath,
          });
          if (session.current !== v) break;
          setQueue((rows) =>
            rows.filter((r) => r.id !== job.id || r.created !== job.created),
          );
          setSaved((rows) =>
            rows.map((b) =>
              b.role !== "Petugas" || b.id !== job.up
                ? b
                : {
                    ...b,
                    samples: b.samples
                      .filter((s) => s.id !== result.id)
                      .concat({ ...result, photoPath: !!result.photoPath })
                      .sort((a, c) => Number(a.nus) - Number(c.nus)),
                  },
            ),
          );
          setLatest("Terkirim · Blok " + job.block + " · NUS " + job.nus);
        }
        attempt.current = 0;
      } catch {
        transient = true;
        setLatest(
          "Koneksi atau sesi belum siap. Antrean tetap tersimpan. Masuk kembali jika sesi berakhir.",
        );
      } finally {
        lock.current = false;
        setSending(false);
        if (!wrongAccount && session.current === v && navigator.onLine) {
          try {
            const remaining = await jobs(v);
            if (session.current !== v) return;
            setQueue(remaining);
            if (remaining.some((j) => !j.error)) {
              const delay = transient
                ? Math.min(300000, 10000 * 2 ** attempt.current++) +
                  Math.random() * 2000
                : 3000;
              timer.current = setTimeout(() => void flush(v), delay);
            }
          } catch {
            report(
              "Antrean belum dapat diperiksa. Buka kembali Ruang lapangan.",
            );
          }
        }
      }
    },
    [client, reload],
  );
  useEffect(() => {
    if (vault && online) void flush(vault);
  }, [vault, online, flush]);
  async function save(b: Block, s: any, form: HTMLFormElement) {
    if (!vault || !writable(b)) return;
    const f = new FormData(form),
      name = String(f.get("identity") ?? "").trim(),
      lat = Number(f.get("lat")),
      lng = Number(f.get("lng"));
    const camera = f.get("camera") as File | null;
    const gallery = f.get("photo") as File | null;
    const file = camera?.size ? camera : gallery;
    if (
      !name ||
      !f.get("lat") ||
      !f.get("lng") ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180
    )
      return report("Lengkapi nama dan periksa koordinat.");
    if (b.policy === "WAJIB" && !file?.size && !s.photoPath)
      return report("Lampirkan foto sebelum menyelesaikan pencacahan.");
    if (!f.get("confirm"))
      return report("Konfirmasikan lokasi terlebih dahulu.");
    wait(true);
    report("");
    notify("");
    try {
      if (file?.size) await ensurePhotoIsToday(file);
      const photo = file?.size ? await compressSamplePhoto(file) : undefined;
      const data = {
        identity: name,
        geoLat: lat,
        geoLng: lng,
        geoCapturedAt: new Date().toISOString(),
        cacahStatus: "Selesai",
        approvalStatus: "Menunggu",
      };
      const input = {
        userProgressId: b.id,
        ...(s.id
          ? { updateSamples: [{ id: s.id, ...data }] }
          : { createSamples: [{ nus: s.nus, ...data }] }),
      };
      const job: Job = {
        id: b.id + ":" + (s.id ?? "new:" + s.nus),
        up: b.id,
        activityId: b.activityId,
        name: b.name,
        block: b.block,
        nus: s.nus,
        expected: s.updatedAt ?? "",
        created: Date.now(),
        input,
        hasPhoto: !!photo,
      };
      await enqueue(vault, job, photo);
      if (session.current !== vault) return;
      setQueue((rows) =>
        rows.some((r) => r.id === job.id) ? rows : [...rows, job],
      );
      edit(undefined);
      notify("Tersimpan di perangkat · NUS " + s.nus);
      void flush(vault);
    } catch (e) {
      report(message(e));
    } finally {
      wait(false);
    }
  }
  async function retry(job: Job, discard = false) {
    if (!vault || sending) return;
    if (
      discard &&
      !window.confirm(
        "Buang hanya isian lokal beserta foto antrean ini? Data server tidak berubah.",
      )
    )
      return;
    try {
      await settle(vault, job, discard ? null : "");
      await reload(vault);
      if (!discard) void flush(vault);
    } catch (e) {
      report(message(e));
    }
  }
  const locate = (form: HTMLFormElement) => {
    if (!navigator.geolocation)
      return report("Lokasi tidak tersedia. Masukkan koordinat manual.");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!form.isConnected) return;
        (form.elements.namedItem("lat") as HTMLInputElement).value = String(
          pos.coords.latitude,
        );
        (form.elements.namedItem("lng") as HTMLInputElement).value = String(
          pos.coords.longitude,
        );
        (form.elements.namedItem("confirm") as HTMLInputElement).checked =
          false;
        report("");
      },
      () =>
        report(
          "Lokasi belum didapat. Periksa GPS atau masukkan koordinat manual.",
        ),
      { timeout: 15000, enableHighAccuracy: true },
    );
  };
  return (
    <div id="simanis-field-shell">
      <header className="bg-orange-500 text-white p-4 flex items-center justify-between gap-2">
        <h1 className="font-semibold">SIMANIS · Ruang lapangan</h1>
        <ThemePicker />
      </header>
      <main className="mx-auto max-w-2xl p-4 text-sm space-y-4">
        <div className="desk-status flex justify-between gap-2">
          <strong>
            {online ? "Jaringan terdeteksi" : "Offline · data perangkat"}
          </strong>
          {vault&&<a className="phone-only underline" href="#field-queue">{queue.length} antrean</a>}
          {online && (
            <a href="/" className="text-blue-700 underline">
              Kembali ke SIMANIS
            </a>
          )}
        </div>
        {!vault ? (
          <form
            className={card}
            onSubmit={(e) => {
              e.preventDefault();
              void enter();
            }}
          >
            <h2 className="font-semibold text-lg">Buka penugasan tersimpan</h2>
            {checking?<p>Memeriksa blok di perangkat…</p>:!accounts.length ? (
              <p>
                Belum ada blok di perangkat ini. Saat online, pilih Siapkan blok
                offline di detail Petugas atau Pengawas.
              </p>
            ) : (
              <>
                <label className="block">
                  Akun lokal{" "}
                  <select
                    className={control}
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                  >
                    {accounts.map((id) => (
                      <option key={id} value={id}>
                        …{id.slice(-6)}
                      </option>
                    ))}
                  </select>
                </label>
                <input
                  className={control}
                  placeholder="PIN offline"
                  type="password"
                  autoComplete="off"
                  inputMode="numeric"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                />
                <button className={action} disabled={busy}>
                  Buka
                </button>
              </>
            )}
          </form>
        ) : (
          <>
            <section id="field-queue" style={{scrollMarginTop:70}} className={card}>
              <div className="flex flex-wrap items-center gap-2">
                <strong className="mr-auto">
                  {queue.length} dalam antrean
                </strong>
                <button
                  className={action}
                  disabled={!online || sending || !queue.some((j) => !j.error)}
                  onClick={() => void flush(vault)}
                >
                  {sending ? "Mengirim…" : "Kirim sekarang"}
                </button>
                <button
                  className={control}
                  disabled={busy || sending}
                  onClick={() => window.location.reload()}
                >
                  Kunci
                </button>
              </div>
              <p>
                Biarkan halaman terbuka untuk mengirim otomatis saat jaringan
                kembali. Jika ditutup, buka kembali dengan PIN. Gunakan akun
                yang sama.
              </p>
              {latest && (
                <p role="status" className="font-semibold">
                  {latest}
                </p>
              )}
              {queue.map((j) => (
                <details
                  key={j.id}
                  className={j.error ? warn : "rounded-lg bg-blue-50 p-2"}
                >
                  <summary className="cursor-pointer">
                    {j.name} · {j.block} · NUS {j.nus} ·{" "}
                    {j.error ? "Perlu diperiksa" : "Belum terkirim"}
                  </summary>
                  <p>
                    {itemOf(j).identity} · {itemOf(j).geoLat},{" "}
                    {itemOf(j).geoLng} {j.hasPhoto ? "· Ada foto" : ""}
                  </p>
                  {j.error && (
                    <>
                      <p>{j.error}</p>
                      <button
                        className={control}
                        disabled={sending || !online}
                        onClick={() => retry(j)}
                      >
                        Coba lagi
                      </button>
                    </>
                  )}
                  {j.hasPhoto && (
                    <button
                      className={control}
                      onClick={async () => {
                        try {
                          const file = await picture(vault, j);
                          if (!file) return;
                          const a = document.createElement("a");
                          a.href = URL.createObjectURL(file);
                          a.download = "sampel-" + j.nus + ".jpg";
                          a.click();
                          setTimeout(() => URL.revokeObjectURL(a.href), 30000);
                        } catch (e) {
                          report(message(e));
                        }
                      }}
                    >
                      Salin foto
                    </button>
                  )}
                  <button
                    className={control}
                    disabled={sending}
                    onClick={() => retry(j, true)}
                  >
                    Buang isian lokal
                  </button>
                </details>
              ))}
            </section>
            {note && (
              <p role="status" className="text-green-700">
                {note}
              </p>
            )}
            {!block ? (
              <section className={card}>
                <h2 className="font-semibold text-lg">Blok tersimpan</h2>
                {saved.map((b) => (
                  <button
                    key={keyOf(b)}
                    className="block w-full rounded-lg p-3 bg-blue-50 text-left"
                    onClick={() => select(keyOf(b))}
                  >
                    <strong>
                      {b.name} · {b.block}
                    </strong>
                    <br />
                    {b.area} · {b.role} · {b.samples.length} sampel
                    <br />
                    Salinan {new Date(b.saved).toLocaleString("id-ID")}
                  </button>
                ))}
                <p>
                  Siapkan ulang blok saat online untuk memperbarui penugasan.
                  Foto lama dan peta tidak disalin.
                </p>
                <button
                  className={control}
                  disabled={sending || busy || !!queue.length}
                  onClick={async () => {
                    if (
                      window.confirm(
                        "Hapus PIN dan seluruh salinan lokal akun ini? Data server tetap ada.",
                      )
                    ) {
                      try {
                        await forget(vault);
                        location.reload();
                      } catch {
                        report("Kirim seluruh antrean dahulu.");
                      }
                    }
                  }}
                >
                  Hapus salinan perangkat
                </button>
              </section>
            ) : (
              <section className={card}>
                <button
                  className={control}
                  disabled={busy}
                  onClick={() => {
                    if (draft) edit(undefined);
                    else select("");
                    report("");
                  }}
                >
                  ← Kembali
                </button>
                <h2 className="font-semibold text-lg">
                  {block.name} · {block.block}
                </h2>
                <p>
                  {block.role} · {block.area} · Salinan{" "}
                  {new Date(block.saved).toLocaleString("id-ID")}
                </p>
                {!writable(block) && (
                  <p className={warn}>
                    {block.role === "Pengawas"
                      ? "Hanya baca. Buka panel Pengawas saat online untuk menyetujui atau menolak."
                      : "Di luar masa kegiatan. Hanya baca."}
                  </p>
                )}
                {!draft ? (
                  <>
                    {block.samples.map((s) => {
                      const pending = queue.some(
                        (j) =>
                          j.up === block.id &&
                          j.input.updateSamples?.[0].id === s.id,
                      );
                      return (
                        <div
                          key={s.id}
                          className="rounded-lg border p-3 space-y-1"
                        >
                          <strong>
                            {s.nus} · {s.identity}
                          </strong>
                          <p>
                            {s.cacahStatus === "Selesai"
                              ? "Selesai dicacah"
                              : "Belum dicacah"}{" "}
                            · {s.approvalStatus} ·{" "}
                            {s.photoPath ? "Ada foto" : "Tanpa foto"}
                          </p>
                          <p>
                            {s.geoLat ?? "—"}, {s.geoLng ?? "—"}
                          </p>
                          {pending ? (
                            <p className="text-amber-800">
                              Ada isian di antrean
                            </p>
                          ) : (
                            writable(block) &&
                            s.approvalStatus !== "Disetujui" && (
                              <button
                                className={action}
                                onClick={() => {
                                  edit(s);
                                  report("");
                                  notify("");
                                }}
                              >
                                Isi sampel
                              </button>
                            )
                          )}
                        </div>
                      );
                    })}
                    {block.listing && writable(block) && (
                      <button
                        className={action}
                        onClick={() =>
                          edit({
                            nus: String(
                              1 +
                                Math.max(
                                  0,
                                  ...block.samples.map(
                                    (s) => Number(s.nus) || 0,
                                  ),
                                  ...queue
                                    .filter((j) => j.up === block.id)
                                    .map((j) => Number(j.nus) || 0),
                                ),
                            ).padStart(3, "0"),
                          })
                        }
                      >
                        Tambah sampel listing
                      </button>
                    )}
                  </>
                ) : (
                  <form
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void save(block, draft, e.currentTarget);
                    }}
                  >
                    <strong>NUS {draft.nus}</strong>
                    <label className="block">
                      Nama responden
                      <input
                        name="identity"
                        required
                        className={control + " w-full"}
                        defaultValue={draft.identity}
                      />
                    </label>
                    <button
                      type="button"
                      className={control}
                      onClick={(e) => locate(e.currentTarget.form!)}
                    >
                      Ambil koordinat GPS
                    </button>
                    <div className="flex gap-2">
                      {["lat", "lng"].map((k, i) => (
                        <label key={k} className="min-w-0">
                          {i ? "Bujur" : "Lintang"}
                          <input
                            name={k}
                            className={control + " w-full"}
                            type="number"
                            step="any"
                            required
                            defaultValue={i ? draft.geoLng : draft.geoLat}
                          />
                        </label>
                      ))}
                    </div>
                    {block.policy !== "TIDAK_PERLU" && (
                      <label className="block">
                        Foto {block.policy === "WAJIB" ? "wajib" : "opsional"}{" "}
                        {draft.photoPath
                          ? "· foto lama dipakai jika tidak diganti"
                          : ""}
                        <span className="block">Ambil foto hari ini</span>
                        <input
                          className="block max-w-full"
                          name="camera"
                          type="file"
                          accept="image/*"
                          capture="environment"
                          aria-label="Ambil foto hari ini"
                          onChange={(e) => {
                            if (e.target.files?.length)
                              (
                                e.target.form!.elements.namedItem(
                                  "photo",
                                ) as HTMLInputElement
                              ).value = "";
                          }}
                        />
                        <span className="block">
                          Atau pilih berkas dengan tanggal foto hari ini
                        </span>
                        <input
                          className="block max-w-full"
                          name="photo"
                          aria-label="Pilih foto hari ini"
                          onChange={(e) => {
                            if (e.target.files?.length)
                              (
                                e.target.form!.elements.namedItem(
                                  "camera",
                                ) as HTMLInputElement
                              ).value = "";
                          }}
                          type="file"
                          accept="image/*"
                        />
                      </label>
                    )}
                    <label className="block">
                      <input type="checkbox" name="confirm" /> Koordinat sudah
                      benar
                    </label>
                    <button className={action+" desk-submit"} disabled={busy}>
                      {busy ? "Menyimpan…" : "Simpan ke antrean"}
                    </button>
                  </form>
                )}
              </section>
            )}
          </>
        )}
        {error && (
          <p role="alert" className={warn}>
            {error}
          </p>
        )}
      </main>
    </div>
  );
}
