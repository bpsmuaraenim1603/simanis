"use client";
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { deviceVault, storeBlock } from "@/src/utils/fieldVault";
import { fieldBlock, prepareOnce } from "@/src/utils/fieldDownload";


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
export function FieldCopy({
  owner,
  detail,
  review = false,
}: {
  owner: string;
  detail?: any;
  review?: boolean;
}) {
  const online = useOnline();
  const last = useRef("");
  useEffect(() => {
    if (
      !online ||
      !owner ||
      !detail?.id ||
      !detail.samples ||
      !detail.subSurveyActivity ||
      detail.progressRole !== "PETUGAS" ||
      (!review && owner !== detail.userId)
    )
      return;
    const key = detail.id;
    const signature = JSON.stringify([
      owner,
      review,
      key,
      detail.lastUpdated,
      detail.subSurveyActivity,
      detail.samples.map((s: any) => [
        s.id,
        s.updatedAt,
        s.approvalStatus,
        s.cacahStatus,
      ]),
    ]);
    if (last.current === signature) return;
    last.current = signature;
    async function save() {
      const v = await deviceVault(owner);
      await storeBlock(v, fieldBlock(detail, review));
      await prepareOnce();
    }
    void save().catch((e) => {
      last.current = "";
      toast.error(
        e?.name === "QuotaExceededError"
          ? "Penyimpanan perangkat penuh."
          : e.message || "Salinan offline belum siap.",
        { id: "field-copy" },
      );
    });
  }, [online, owner, review, detail]);
  return null;
}
