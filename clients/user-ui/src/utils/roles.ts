export type RoleName =
  | "User"
  | "Supervisor"
  | "Admin"
  | "Superadmin"
  | "Keuangan";

export const getRoles = (user: any): RoleName[] => {
  if (!user) return [];

  if (Array.isArray(user.roles)) {
    return user.roles.filter(Boolean);
  }

  if (user.primaryRole) {
    return [user.primaryRole];
  }

  if (user.role) {
    return [user.role];
  }

  return [];
};

export const hasRole = (user: any, role: RoleName): boolean => {
  return getRoles(user).includes(role);
};

export const hasAnyRole = (
  user: any,
  roles: RoleName[]
): boolean => {
  const userRoles = getRoles(user);
  return roles.some((r) => userRoles.includes(r));
};

// The same stored role describes either the primary category or an access grant.
export const roleInfo = {
  User: { category: "Pegawai Mitra", access: "Petugas", purpose: "Masuk rekap dan pemeriksaan batas honor mitra." },
  Supervisor: { category: "Pegawai Organik", access: "Pengawas", purpose: "Untuk pegawai organik nonketua yang masuk daftar IKI Pegawai." },
  Admin: { category: "Ketua Tim", access: "Admin", purpose: "Dapat dipilih sebagai ketua di Manajemen Tim." },
  Keuangan: { category: "Keuangan", access: "Keuangan", purpose: "Untuk pegawai organik yang menangani keuangan." },
  Superadmin: { category: "Superadmin", access: "Super Admin", purpose: "Untuk pengelola sistem dan hak akses pengguna." },
} satisfies Record<RoleName, { category: string; access: string; purpose: string }>;

export const roleNames = Object.keys(roleInfo) as RoleName[];

export function categoryLabel(role?: string | null) {
  return roleInfo[role as RoleName]?.category ?? (role || "Belum ditentukan");
}

export function landingPath(user: any) {
  return hasRole(user, "User") ? "/user" : hasRole(user, "Supervisor") ? "/supervisor" : "/dashboard";
}
