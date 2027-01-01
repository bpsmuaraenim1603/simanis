"use client";
import ThemePicker from "@/src/components/ThemePicker";
import React, { useEffect } from "react";
import BPS from "../../public/BPS.png";
import AuthScreen from "./AuthScreen";
import useUser from "../hooks/useUser";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { hasRole } from "../utils/roles";

function HomeScreen() {
  const { user, loading } = useUser();
  const router = useRouter();

  useEffect(() => {
    if (user) {
      if (hasRole(user, "User")) {
        toast.success(
          "Anda sudah login. Mengarahkan langsung ke Halaman Petugas"
        );
        router.replace("/user");
      } else if (hasRole(user, "Supervisor")) {
        toast.success(
          "Anda sudah login. Mengarahkan langsung ke Halaman Pengawas"
        );
        router.replace("/supervisor");
      } else {
        toast.success("Anda sudah login. Mengarahkan ke Halaman Beranda");
        router.replace("/dashboard");
      }
    }
  }, [user, loading, router]);

  return (
    <div className="w-full">
      {/* Header */}
      <div className="bg-orange-900 w-full">
        <div className="max-w-screen-xl px-4 sm:px-6 lg:px-8 py-3 flex items-center gap-3 sm:gap-4">
          <img
            alt="Badan Pusat Statistik"
            src={BPS.src}
            className="h-10 sm:h-12 w-auto"
          />
          <h1 className="uppercase text-white font-Poppins font-semibold italic leading-tight text-sm sm:text-base lg:text-lg">
            Badan Pusat Statistik <br />
            Kabupaten Muara Enim
          </h1>
          <div className="ml-auto"><ThemePicker /></div>
        </div>
      </div>

      {/* Hero */}
      <div className="bg-orange-500 w-full min-h-screen">
        <div className="max-w-screen-xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12 lg:py-20 flex flex-col items-center gap-8 lg:gap-20 lg:flex lg:flex-row lg:justify-between">
          {/* Teks & CTA */}
          <div className="w-full text-center space-y-4 sm:space-y-6">
            <h2 className="text-white text-2xl sm:text-3xl lg:text-4xl font-semibold font-Poppins">
              Selamat Datang di SIMANIS!
            </h2>
            <p className="text-white text-base sm:text-lg font-Poppins">
              Sistem Integrasi Monitoring Administrasi dan Teknis
            </p>
            <a
              href="https://muaraenimkab.bps.go.id/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center py-3 px-6 rounded-lg cursor-pointer bg-orange-900 shadow-md min-h-[45px] w-full sm:w-auto min-w-[150px] text-[16px] text-white font-Poppins font-semibold"
            >
              Contact Us
            </a>
          </div>

          <div className="w-full max-w-md">
            <AuthScreen />
          </div>
        </div>
      </div>
    </div>
  );
}

export default HomeScreen;
