// Downscale + re-encode an image in the browser before upload. Phone photos are
// often 3–12 MB; this brings them to a few hundred KB, so they save and load far
// faster. Always safe: on any failure (or if it wouldn't shrink), the original
// file is returned unchanged, so an upload never breaks because of compression.
export async function compressImage(
  file: File,
  { maxDim = 1600, quality = 0.8 }: { maxDim?: number; quality?: number } = {}
): Promise<File> {
  if (typeof document === 'undefined') return file;
  // Only raster photos; leave GIFs/SVGs/etc. and already-small files alone.
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
  if (file.size < 300 * 1024) return file;

  try {
    let width = 0;
    let height = 0;
    let source: CanvasImageSource;
    let bitmap: ImageBitmap | null = null;

    try {
      bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
      source = bitmap;
    } catch {
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = reject;
          i.src = url;
        });
        width = img.naturalWidth;
        height = img.naturalHeight;
        source = img;
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    if (!width || !height) return file;

    const scale = Math.min(1, maxDim / Math.max(width, height));
    const w = Math.round(width * scale);
    const h = Math.round(height * scale);

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(source, 0, 0, w, h);
    if (bitmap) bitmap.close();

    const blob: Blob | null = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
    );
    if (!blob || blob.size >= file.size) return file; // no real gain → keep original

    const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() });
  } catch {
    return file;
  }
}
