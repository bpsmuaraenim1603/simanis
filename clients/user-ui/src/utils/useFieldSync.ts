import { useEffect, useCallback, useState } from "react";
import { gql, useApolloClient } from "@apollo/client";
import { deviceVault, pendingCount, jobs, Vault } from "./fieldVault";
import { drain, identityQuery, tagPrefix } from "./fieldQueue";
import { send } from "./fieldApi";
import { fieldOwner } from "./fieldSession";

export const WHO = gql(identityQuery);
export async function scheduleFieldSync(owner: string) {
  try {
    if (
      !("serviceWorker" in navigator) ||
      !("cookieStore" in window) ||
      !("SyncManager" in window) ||
      !navigator.locks
    )
      return;
    const reg = await navigator.serviceWorker.ready;
    await (reg as any).sync.register(tagPrefix + owner);
  } catch {
    /* Retry on the next online event or authenticated visit. */
  }
}

export function useFieldSync(
  owner?: string,
  vault?: Vault,
  reload?: (v: Vault) => Promise<void>,
) {
  const client = useApolloClient();
  const [sending, setSending] = useState(false),
    [latest, setLatest] = useState("");
  const flush = useCallback((v: Vault) => {
    window.dispatchEvent(new CustomEvent("field-queued", { detail: v.owner }));
  }, []);
  useEffect(() => {
    if (!owner) return;
    const account = owner;
    let active = true,
      busy = false,
      again = false,
      attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel(tagPrefix + account)
        : null;
    const refresh = async (success: boolean) => {
      if (!active) return;
      if (vault && reload) await reload(vault);
      window.dispatchEvent(new Event("field-count"));
      if (success) {
        window.dispatchEvent(
          new CustomEvent("field-sent", { detail: account }),
        );
        if (!vault)
          void client.refetchQueries({ include: "active" }).catch(() => {});
      }
    };
    if (channel)
      channel.onmessage = (e) => {
        if (e.data?.ok) setLatest("Antrean terkirim.");
        void refresh(!!e.data?.ok).catch(() => {});
      };
    async function run() {
      if (!active || !navigator.onLine) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      clearTimeout(timer);
      let sent = false,
        changed = false,
        retry = false;
      try {
        if (!(await pendingCount(account))) return;
        const v = vault ?? (await deviceVault(account));
        if (!active) return;
        setSending(true);
        await drain(
          v,
          async () => {
            if ((await fieldOwner()) !== account) throw Error("session");
            const auth = await client.query({
              query: WHO,
              fetchPolicy: "no-cache",
              context: {
                queryDeduplication: false,
                fetchOptions: { signal: AbortSignal.timeout(15000) },
              },
            });
            return auth.data?.getLoggedInUser?.user?.id;
          },
          (j, file) =>
            send(client, account, j.activityId, j.expected, j.input, file),
          () => active && navigator.onLine,
          (j, ok) => {
            sent ||= ok;
            changed = true;
            if (active)
              setLatest(
                ok
                  ? "Terkirim · Blok " + j.block + " · NUS " + j.nus
                  : "Ada isian yang perlu diperiksa.",
              );
          },
        );
        attempt = 0;
        retry = (await jobs(v)).some((j) => !j.error);
      } catch {
        retry = true;
        if (active)
          setLatest(
            "Koneksi atau sesi belum siap. Antrean tetap tersimpan. Masuk kembali jika sesi berakhir.",
          );
      } finally {
        busy = false;
        if (active) setSending(false);
        if (changed) {
          if (active) channel?.postMessage({ ok: sent });
          else if (typeof BroadcastChannel !== "undefined") {
            const done = new BroadcastChannel(tagPrefix + account);
            done.postMessage({ ok: sent });
            done.close();
          }
          void refresh(sent).catch(() => {});
        }
        if (active && (again || retry)) {
          const delay = again ? 0 : Math.min(300000, 10000 * 2 ** attempt++);
          again = false;
          timer = setTimeout(run, delay);
        }
      }
    }
    const queued = (e: Event) => {
      if ((e as CustomEvent).detail === account) {
        void run();
        void scheduleFieldSync(account);
      }
    };
    const resume = () => {
      if (document.visibilityState === "visible") void run();
    };
    void run();
    window.addEventListener("online", run);
    window.addEventListener("field-queued", queued);
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      clearTimeout(timer);
      channel?.close();
      window.removeEventListener("online", run);
      window.removeEventListener("field-queued", queued);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [owner, vault, reload, client]);
  return { flush, sending, latest, setLatest };
}
