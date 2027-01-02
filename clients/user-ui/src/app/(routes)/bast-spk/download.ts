export type DocumentFile = { filename: string; base64: string };

export function saveFile(blob: Blob, filename: string) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function downloadFile(file: DocumentFile) {
  const bytes = Uint8Array.from(atob(file.base64), (ch) => ch.charCodeAt(0));
  const type = file.filename.endsWith(".docx")
    ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  saveFile(new Blob([bytes], { type }), file.filename);
}

export async function documentZip(files: DocumentFile[]) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (const file of files)
    zip.file(file.filename, file.base64, { base64: true });
  // DOCX and XLSX are already compressed.
  return zip.generateAsync({ type: "blob", compression: "STORE" });
}
