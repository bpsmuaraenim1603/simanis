"use client";
import { useEffect, useRef, useState } from "react";
import {
  Block,
  hasVault,
  unlock,
  storeBlock,
  jobs,
  Vault,
} from "@/src/utils/fieldVault";
import { prepare } from "@/src/utils/fieldApi";
export function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const check = () => setOnline(navigator.onLine);
    check();
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    return () => {
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
    };
  }, []);
  return online;
}
export const action =
  "rounded-lg bg-blue-700 px-3 py-2 font-semibold text-sm text-white disabled:opacity-50";
export const control =
  "rounded-lg border bg-white px-3 py-2 text-sm text-gray-900";
export function OfflinePanel({
  owner,
  detail,
  review = false,
}: {
  owner: string;
  detail?: any;
  review?: boolean;
}) {
  const online = useOnline();
  const [show, setShow] = useState(false),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState(""),
    [failure, setFailure] = useState("");
  const [ready, setReady] = useState<boolean>(),
    [pin, setPin] = useState(""),
    [repeat, setRepeat] = useState("");
  const access = useRef<Vault | null>(null);
  const key = detail?.id;
  useEffect(() => {
    access.current = null;
    setReady(undefined);
    if (owner)
      hasVault(owner)
        .then(setReady)
        .catch(() =>
          setFailure("IndexedDB tidak tersedia. Periksa izin penyimpanan."),
        );
  }, [owner]);
  useEffect(() => {
    setShow(false);
    setNote("");
    setPin("");
    setRepeat("");
  }, [key]);
  async function save() {
    setBusy(true);
    setFailure("");
    setNote("");
    try {
      if (!online) throw Error("Sambungkan internet untuk mengunduh blok.");
      if (!ready && pin !== repeat) throw Error("Ulangi PIN yang sama.");
      if (
        !detail?.samples ||
        !detail?.subSurveyActivity ||
        detail.progressRole !== "PETUGAS" ||
        (!review && owner !== detail.userId)
      )
        throw Error("Muat kembali detail penugasan.");
      const v = access.current ?? (await unlock(owner, pin, !ready));
      if (v.owner !== owner)
        throw Error("Masuk kembali dengan akun yang sesuai.");
      setReady(true);
      setPin("");
      setRepeat("");
      if (!access.current) await prepare();
      access.current = v;
      if ((await jobs(v)).some((j) => j.up === key))
        throw Error("Kirim antrean blok ini dahulu.");
      const a = detail.subSurveyActivity;
      const block: Block = {
        id: key,
        role: review ? "Pengawas" : "Petugas",
        name: a.name,
        activityId: a.id,
        block: detail.blockCount ?? "-",
        area: [detail.district?.name, detail.village?.name]
          .filter(Boolean)
          .join(" · "),
        listing: a.activityType?.toLowerCase() === "listing",
        saved: Date.now(),
        policy: a.photoPolicy ?? "OPSIONAL",
        status:
          a.photosArchived ||
          a.archiveState === "DIHAPUS" ||
          a.archiveState === "PENGHAPUSAN"
            ? "SELESAI"
            : a.status,
        start: a.startDate,
        end: a.endDate,
        samples: detail.samples.map(
          ({
            id,
            nus,
            identity,
            geoLat,
            geoLng,
            cacahStatus,
            approvalStatus,
            photoPath,
            updatedAt,
          }: any) => ({
            id,
            nus,
            identity,
            geoLat,
            geoLng,
            cacahStatus,
            approvalStatus,
            photoPath: !!photoPath,
            updatedAt,
          }),
        ),
      };
      await storeBlock(v, block);
      setNote(
        "Blok " +
          block.block +
          " siap offline · " +
          block.samples.length +
          " sampel. Buka Ruang lapangan sebelum berangkat.",
      );
      setShow(false);
    } catch (e: any) {
      setFailure(
        e.name === "QuotaExceededError"
          ? "Ruang perangkat penuh."
          : e.message || "Blok belum tersimpan.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rounded-xl border bg-white p-3 text-sm space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <strong className={online ? "text-green-700" : "text-amber-800"}>
          {online ? "Akses offline" : "Tidak ada jaringan"}
        </strong>
        <a className="font-semibold text-blue-700 underline" href="/lapangan">
          Ruang lapangan
        </a>
        {key && (
          <button
            type="button"
            className={control}
            disabled={!online || busy || ready === undefined}
            onClick={() => setShow(!show)}
          >
            {show ? "Batal" : "Siapkan blok offline"}
          </button>
        )}
      </div>
      <p className="text-gray-600">
        {review
          ? "Pengawas hanya dapat membaca detail offline. Persetujuan memerlukan jaringan."
          : "Pilih blok dan siapkan saat online. Gunakan Ruang lapangan untuk mengisi tanpa jaringan dan mengirim antrean."}
      </p>
      {show && (
        <div className="space-y-2">
          <p>
            Gunakan perangkat pribadi. Identitas dan koordinat disimpan
            terenkripsi. Foto lama dan peta memerlukan internet. PIN tidak dapat
            dipulihkan. Jangan hapus data situs sebelum semua isian terkirim.
          </p>
          {!access.current && (
            <div className="flex flex-wrap gap-2">
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                className={control}
                placeholder={ready ? "PIN offline" : "Buat PIN 6–12 angka"}
                aria-label="PIN offline"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
              {!ready && (
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  className={control}
                  placeholder="Ulangi PIN"
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value)}
                />
              )}
            </div>
          )}
          <button
            type="button"
            disabled={busy}
            className={action}
            onClick={save}
          >
            {busy ? "Menyiapkan…" : "Simpan blok di perangkat"}
          </button>
        </div>
      )}
      {failure && (
        <p role="alert" className="text-red-700">
          {failure}
        </p>
      )}
      {note && (
        <p role="status" className="text-green-700">
          {note}
        </p>
      )}
    </section>
  );
}
