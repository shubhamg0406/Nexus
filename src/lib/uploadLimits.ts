/** Vercel rejects request bodies over 4.5 MB before the app sees them; this leaves room for the form around the file. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export function assertUploadSize(file: File) {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error(`${file.name || 'This file'} is larger than 4 MB. Choose a smaller file.`);
}

/** Shrinks a large photo so that it can be uploaded. Files the browser cannot draw (PDF, some HEIC) come back unchanged. */
export async function shrinkImage(file: File): Promise<File> {
  if (file.size <= MAX_UPLOAD_BYTES || !file.type.startsWith('image/')) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob ? new File([blob], file.name, { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}
