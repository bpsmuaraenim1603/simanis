import Cookies from "js-cookie";
export const fieldSessionKey = "simanis:field-session";
export function closeFieldSession() {
  try {
    localStorage.removeItem(fieldSessionKey);
  } catch {}
}
async function fingerprint(owner: string) {
  const token = Cookies.get("refresh_token") || Cookies.get("access_token");
  if (!token || !owner || !crypto.subtle) return "";
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(owner + "|" + token),
  );
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export async function rememberSession(owner: string) {
  const stamp = await fingerprint(owner);
  if (stamp)
    localStorage.setItem(fieldSessionKey, JSON.stringify({ owner, stamp }));
}
export async function fieldOwner(): Promise<string> {
  const raw = localStorage.getItem(fieldSessionKey);
  if (!raw) return "";
  const { owner, stamp } = JSON.parse(raw);
  return stamp && stamp === (await fingerprint(owner)) ? owner : "";
}
