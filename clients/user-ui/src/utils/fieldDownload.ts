import { useEffect, useState } from "react";
import { gql, useApolloClient } from "@apollo/client";
import { Block, Vault, deviceVault, jobs, storeBlock } from "./fieldVault";
import { fieldOwner, rememberSession } from "./fieldSession";
import { prepare } from "./fieldApi";

const FEED = gql`
  query MyActiveSurveyFieldBlocks($after: String!) {
    myActiveFieldBlocks(after: $after)
  }
`;

let prepared: Promise<void> | undefined;
export function prepareOnce() {
  return (prepared ??= prepare().catch((error) => {
    prepared = undefined;
    throw error;
  }));
}
export function fieldBlock(detail: any, review: boolean): Block {
  const key = detail.id;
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

  return block;
}

export function useFieldDownload(
  owner?: string,
  vault?: Vault,
  reload?: (v: Vault) => Promise<void>,
) {
  const client = useApolloClient();
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!owner) return;
    const account = owner;
    let active = true,
      busy = false,
      last = 0;
    let repeat = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function download() {
      if (!active || busy || !navigator.onLine) return;
      clearTimeout(retry);
      busy = true;
      setStatus("Menyiapkan penugasan aktif…");
      try {
        if (!vault) await rememberSession(account);
        if (!active || (await fieldOwner()) !== account) throw Error();
        const v = vault ?? (await deviceVault(account));
        // A queued edit may finish uploading while a page is in flight.
        const pending = new Set((await jobs(v)).map((job) => job.up));
        let after = "",
          count = 0;
        const shell = prepareOnce().then(
          () => true,
          () => false,
        );
        do {
          if (!active || !navigator.onLine) throw Error();
          const result = await client.query({
            query: FEED,
            variables: { after },
            fetchPolicy: "no-cache",
            context: {
              queryDeduplication: false,
              fetchOptions: { signal: AbortSignal.timeout(30000) },
            },
          });
          const page = JSON.parse(result.data.myActiveFieldBlocks);
          if (
            !active ||
            page.owner !== account ||
            (await fieldOwner()) !== account
          )
            throw Error();
          for (const detail of page.items) {
            const review = detail.userId !== account;
            if (!active || (review && detail.superVisorId !== account))
              throw Error();
            if (!pending.has(detail.id))
              await storeBlock(v, fieldBlock(detail, review));
            count++;
          }
          if (page.next && page.next <= after) throw Error();
          after = page.next;
        } while (after);
        if (!(await shell)) throw Error();
        last = Date.now();
        if (active)
          setStatus(
            count
              ? count + " blok aktif siap digunakan offline."
              : "Tidak ada blok aktif saat ini.",
          );
      } catch (e: any) {
        if (
          active &&
          vault &&
          navigator.onLine &&
          e?.name !== "QuotaExceededError"
        )
          retry = setTimeout(download, 60000);
        if (active)
          setStatus(
            e?.name === "QuotaExceededError"
              ? "Penyimpanan perangkat penuh."
              : "Blok belum diperbarui. SIMANIS akan mencoba lagi saat online.",
          );
      } finally {
        busy = false;
        if (active && repeat) {
          repeat = false;
          void download();
        }
        if (active && vault && reload)
          await reload(vault).catch(() =>
            setStatus("Gagal membaca salinan perangkat."),
          );
      }
    }
    const sent = (event: Event) => {
      if (!vault || (event as CustomEvent).detail !== account) return;
      if (busy) repeat = true;
      else void download();
    };
    window.addEventListener("field-sent", sent);
    const resume = () => {
      if (document.visibilityState === "visible" && Date.now() - last > 60000)
        void download();
    };
    void download();
    window.addEventListener("online", download);
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      clearTimeout(retry);
      window.removeEventListener("field-sent", sent);
      window.removeEventListener("online", download);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [owner, client, vault, reload]);
  return status;
}
