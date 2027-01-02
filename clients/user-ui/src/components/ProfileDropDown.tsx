"use client";
import ProfileInitials from "@/src/components/ProfileInitials";
import {closeFieldSession} from "../utils/fieldSession";
import {
  Dropdown,
  DropdownItem,
  DropdownMenu,
  DropdownTrigger,
} from "@heroui/react";
import { useEffect, useState } from "react";
import useUser from "../hooks/useUser";
import toast from "react-hot-toast";
import Cookies from "js-cookie";
import { signOut, useSession } from "next-auth/react";

const ProfileDropDown = () => {
  const [signedIn, setSignedIn] = useState(false);
  const [open, setOpen] = useState(false);
  const { user, loading } = useUser();
  const { data } = useSession();

  const displayUser = data?.user ?? user;

  useEffect(() => {
    if (!loading) setSignedIn(!!user || !!data?.user);
    if (data?.user) addUser(data.user);
  }, [loading, user, data]);

  const handleLogOut = async () => {
    try {
      Cookies.remove("access_token");
      Cookies.remove("refresh_token");
      closeFieldSession();
      if (data?.user) await signOut({redirect:false});
      toast.success("Logout Berhasil!");
      window.location.replace("/");
    } catch {
      toast.error("Gagal logout. Coba lagi.");
    }
  };

  const addUser = async (u: any) => {
    try {
      const res = await fetch("/api/register", {
        method: "POST",
        body: JSON.stringify({ name: u.name, email: u.email }),
        headers: { "Content-Type": "application/json" },
      });
      await res.json();
    } catch {
      // silent
    }
  };

  const openProfile = () => {
    window.location.href = "/profile";
  };

  if (!signedIn) return null;

  return (
    <div className="flex items-center">
      <Dropdown
        placement="bottom-end"
        offset={8}
        isOpen={open}
        onOpenChange={setOpen}
      >
        <DropdownTrigger>
          <button
            aria-label="Buka menu profil"
            title="Profil"
            className="inline-flex items-center justify-center rounded-full focus:outline-none focus:ring-2 focus:ring-white/70"
          >
            <ProfileInitials name={displayUser?.name} />
          </button>
        </DropdownTrigger>

        <DropdownMenu
          aria-label="Aksi Profil"
          className="border rounded-lg bg-white shadow-md text-black max-h-[70vh] overflow-auto w-[calc(100vw-2rem)] sm:w-64"
          itemClasses={{ base: "py-2" }}
        >
          <DropdownItem key="profile" className="h-auto gap-2">
            <p className="text-xs text-gray-500">Nama Petugas</p>
            <p className="font-semibold truncate max-w-[70vw] sm:max-w-[14rem]">
              {displayUser?.name ?? "Pengguna"}
            </p>
            {displayUser?.email && (
              <p className="text-xs text-gray-500 truncate max-w-[70vw] sm:max-w-[14rem]">
                {displayUser.email}
              </p>
            )}
          </DropdownItem>

          <DropdownItem key="profile-settings" onClick={openProfile}>
            Profil Saya
          </DropdownItem>

          <DropdownItem
            key="logout"
            color="danger"
            className="text-red-600"
            onClick={handleLogOut}
          >
            Log Out
          </DropdownItem>
        </DropdownMenu>
      </Dropdown>
    </div>
  );
};

export default ProfileDropDown;
