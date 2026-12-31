type Segment = { url: string; sha: string; size: number };

// A legacy ZIP is a direct signed URL. Large archives are ordered byte ranges
// of the same ZIP. Do not offer a partial download if any range fails.
export async function downloadActivityZip(value: string) {
  if (!value.startsWith("{")) {
    window.location.assign(value);
    return;
  }
  const { filename, parts } = JSON.parse(value) as {
    filename: string;
    parts: Segment[];
  };
  const blocks: Blob[] = [];
  for (const part of parts) {
    const response = await fetch(part.url, { cache: "no-store" });
    if (!response.ok)
      throw new Error("Unduhan ZIP terputus. Silakan unduh ulang.");
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== part.size)
      throw new Error("Bagian ZIP tidak lengkap.");
    if (!window.crypto.subtle)
      throw new Error("Gunakan HTTPS atau localhost untuk memeriksa ZIP.");
    const digest = new Uint8Array(
      await window.crypto.subtle.digest("SHA-256", bytes),
    );
    const sha = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join(
      "",
    );
    if (sha !== part.sha)
      throw new Error("Verifikasi ZIP gagal. Silakan unduh ulang.");
    blocks.push(new Blob([bytes]));
  }
  const url = URL.createObjectURL(
    new Blob(blocks, { type: "application/zip" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
