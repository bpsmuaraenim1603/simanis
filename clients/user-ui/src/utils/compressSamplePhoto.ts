// Keep small details legible by adjusting JPEG quality before reducing resolution.
const MAX_EDGE = 1024;
const TARGET_BYTES = 100_000;

export async function compressSamplePhoto(file: File): Promise<File> {
  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Gambar tidak dapat dibaca."));
      img.src = url;
    });
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    if (!longest) throw new Error("Ukuran foto tidak valid.");
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Perangkat tidak mendukung kompresi gambar.");
    let edge = Math.min(MAX_EDGE, longest);
    let smallest: Blob | undefined;
    while (true) {
      canvas.width = Math.max(
        1,
        Math.round((img.naturalWidth * edge) / longest),
      );
      canvas.height = Math.max(
        1,
        Math.round((img.naturalHeight * edge) / longest),
      );
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.78, 0.7, 0.62, 0.54]) {
        const jpeg = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) =>
              b?.size && b.type === "image/jpeg"
                ? resolve(b)
                : reject(new Error("Kompresi JPEG gagal.")),
            "image/jpeg",
            quality,
          );
        });
        if (!smallest || jpeg.size < smallest.size) smallest = jpeg;
        if (jpeg.size <= TARGET_BYTES) break;
      }
      if (!smallest) throw new Error("Kompresi foto gagal.");
      // Do not shrink past 640 px merely to meet a soft byte target.
      if (smallest.size <= TARGET_BYTES || edge <= 640) break;
      edge = Math.max(640, Math.floor(edge * 0.85));
    }
    return new File([smallest], file.name.replace(/\.[^.]+$/, "") + ".jpg", {
      type: "image/jpeg",
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
