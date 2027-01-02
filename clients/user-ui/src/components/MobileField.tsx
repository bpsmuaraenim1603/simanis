"use client";
import { useFieldSync } from "../utils/useFieldSync";
import { useEffect, useState, useRef } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import {
  ClipboardList,
  House,
  ClipboardCheck,
  CloudOff,
  Download,
} from "lucide-react";
import { getRoles } from "@/src/utils/roles";
import { useFieldDownload } from "../utils/fieldDownload";
import { fieldSessionKey } from "../utils/fieldSession";
import { pendingCount } from "@/src/utils/fieldVault";

type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
let installer: InstallEvent | undefined;
const mobile = "(max-width: 767px)";
export function MobileSetup() {
  useEffect(() => {
    const screen = matchMedia(mobile);
    const setup = () => {
      if (
        (screen.matches || matchMedia("(display-mode: standalone)").matches) &&
        "serviceWorker" in navigator &&
        window.isSecureContext
      )
        navigator.serviceWorker
          .register("/field-sw.js", { scope: "/" })
          .catch(() => {});
    };
    setup();
    const offer = (e: Event) => {
      if (screen.matches) {
        e.preventDefault();
        installer = e as InstallEvent;
      }
    };
    const clear = () => {
      installer = undefined;
      window.dispatchEvent(new Event("simanis-installed"));
    };
    window.addEventListener("beforeinstallprompt", offer);
    window.addEventListener("appinstalled", clear);
    screen.addEventListener("change", setup);
    return () => {
      window.removeEventListener("beforeinstallprompt", offer);
      window.removeEventListener("appinstalled", clear);
      screen.removeEventListener("change", setup);
    };
  }, []);
  return null;
}
export function MobileField({ user }: { user: any }) {
  const path = usePathname(),
    roles = getRoles(user);
  const [count, setCount] = useState<number>(),
    [installed, setInstalled] = useState(true);
  const help = useRef<HTMLDialogElement>(null);
  const worker = roles.includes("User") || roles.includes("Superadmin");
  const review = roles.some((r) =>
    ["Supervisor", "Superadmin", "Admin"].includes(r),
  );
  useFieldSync(user?.id);
  useFieldDownload(worker || review || ["Supervisor", "User"].includes(user?.primaryRole) ? user?.id : undefined);
  useEffect(() => {
    const screen = matchMedia(mobile);
    const sessionChanged = (e: StorageEvent) => {
      if (
        e.key === null ||
        (e.key === fieldSessionKey &&
          (!e.newValue || JSON.parse(e.newValue).owner !== user?.id))
      )
        window.location.replace("/");
    };
    window.addEventListener("storage", sessionChanged);
    const done = () => setInstalled(true);
    const update = () => {
      if (screen.matches && user?.id)
        pendingCount(user.id)
          .then(setCount)
          .catch(() => setCount(undefined));
    };
    setInstalled(
      matchMedia("(display-mode: standalone)").matches ||
        !!(navigator as Navigator & { standalone?: boolean }).standalone,
    );
    update();
    window.addEventListener("simanis-installed", done);
    screen.addEventListener("change", update);
    const events = ["online", "offline", "focus", "pageshow", "field-count"];
    events.forEach((e) => window.addEventListener(e, update));
    return () => {
      events.forEach((e) => window.removeEventListener(e, update));
      screen.removeEventListener("change", update);
      window.removeEventListener("storage", sessionChanged);
      window.removeEventListener("simanis-installed", done);
    };
  }, [user?.id, path]);
  if (!worker && !review) return null;
  async function install() {
    if (installer) {
      try {
        const event = installer;
        installer = undefined;
        await event.prompt();
        if ((await event.userChoice).outcome === "accepted") setInstalled(true);
        return;
      } catch {}
    }
    help.current?.showModal();
  }
  const routes = [
    { href: "/dashboard", label: "Beranda", Icon: House },
    ...(worker
      ? [{ href: "/user", label: "Petugas", Icon: ClipboardList }]
      : []),
    ...(review
      ? [{ href: "/supervisor", label: "Pengawas", Icon: ClipboardCheck }]
      : []),
  ];
  return (
    <div className="phone-only">
      <nav aria-label="Navigasi lapangan" className="field-dock">
        {routes.map(({ href, Icon, label }) => (
          <Link
            key={href}
            href={href}
            prefetch={false}
            aria-current={path === href ? "page" : undefined}
          >
            <Icon size={20} />
            {label}
          </Link>
        ))}
        <a
          href="/lapangan"
          aria-label={
            "Ruang lapangan offline" +
            (count !== undefined ? ", " + count + " dalam antrean" : "")
          }
        >
          <CloudOff size={20} />
          Lapangan{!!count && <b>{count}</b>}
        </a>
        {!installed && (
          <button type="button" onClick={install}>
            <Download size={20} />
            Pasang
          </button>
        )}
      </nav>
      <dialog ref={help} className="install-help">
        <h2 className="text-lg font-bold">Pasang SIMANIS</h2>
        <p>
          <strong>Android</strong> · Buka menu Chrome lalu pilih Pasang aplikasi
          atau Tambahkan ke layar utama.
        </p>
        <p>
          <strong>iPhone</strong> · Di Safari ketuk Bagikan, lalu Tambahkan ke
          Layar Utama.
        </p>
        <p>
          Buka dari ikon baru dan masuk saat online. Blok aktif diunduh
          otomatis. Periksa salinannya melalui tombol Lapangan.
        </p>
        <button
          type="button"
          className="bg-blue-700 text-white w-full rounded-lg"
          onClick={() => help.current?.close()}
        >
          Mengerti
        </button>
      </dialog>
    </div>
  );
}
