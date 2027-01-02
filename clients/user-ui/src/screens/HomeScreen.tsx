"use client";
import { useEffect } from "react";
import { useQuery } from "@apollo/client";
import { GET_USER } from "../graphql/actions/getUser.action";
import { landingPath } from "../utils/roles";
import { useRouter } from "next/navigation";
import ThemePicker from "../components/ThemePicker";
import AuthScreen from "./AuthScreen";
import BPS from "../../public/BPS.png";
import "./welcome.css";

export default function HomeScreen() {
  const router = useRouter();
  const { loading, data, error, refetch } = useQuery(GET_USER, {
    fetchPolicy: "no-cache",
    ssr: false,
  });
  const user = data?.getLoggedInUser?.user;
  useEffect(() => {
    if (user) router.replace(landingPath(user));
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [user, router]);
  if (loading || user)
    return (
      <main className="welcome waiting" role="status">
        Membuka SIMANIS…
      </main>
    );
  const failure = error?.networkError;
  const retry =
    failure &&
    !("statusCode" in failure && [401, 403].includes(failure.statusCode));
  return (
    <main className="welcome font-Poppins">
      <header>
        <img src={BPS.src} alt="" width="56" />
        <strong>
          Badan Pusat Statistik
          <br />
          Kabupaten Muara Enim
        </strong>
        <div className="ml-auto">
          <ThemePicker />
        </div>
      </header>
      <div className="welcome-body">
        <section>
          <div className="welcome-mark" aria-hidden="true">
            {[32, 54, 42, 74, 58, 87, 100].map((h, i) => (
              <i key={i} style={{ height: h + "%" }} />
            ))}
          </div>
          <h1>SIMANIS</h1>
          <p>
            Sistem Integrasi Monitoring
            <br />
            Administrasi dan Teknis
          </p>
          <a
            href="https://muaraenimkab.bps.go.id/"
            target="_blank"
            rel="noopener noreferrer"
          >
            BPS Kabupaten Muara Enim ↗
          </a>
        </section>
        <div className="welcome-card">
          {retry ? (
            <div role="alert" className="p-6 rounded-xl bg-white">
              <p>Sesi belum dapat diperiksa. Periksa koneksi internet.</p>
              <button
                className="mt-4 rounded-lg px-4 py-2 bg-blue-700 text-white"
                onClick={() => void refetch().catch(() => {})}
              >
                Coba lagi
              </button>
            </div>
          ) : (
            <AuthScreen />
          )}
        </div>
      </div>
    </main>
  );
}
