import exifr from "exifr";
function isSameLocalDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export async function ensurePhotoIsToday(file: File) {
  let exifDate: any = null;

  try {
    const exif = await exifr.parse(file, {
      tiff: true,
      exif: true,
      gps: false,
    });
    exifDate =
      exif?.DateTimeOriginal || exif?.CreateDate || exif?.ModifyDate || null;
  } catch {
    exifDate = null;
  }

  if (!exifDate) {
    throw new Error(
      "Tanggal foto tidak bisa diverifikasi. Ambil foto baru dari kamera ya.",
    );
  }

  const photoDate = new Date(exifDate);
  const today = new Date();

  if (!isSameLocalDay(photoDate, today)) {
    throw new Error(
      "Foto bukan dari hari ini. Tolong ambil foto baru hari ini ya.",
    );
  }
}
