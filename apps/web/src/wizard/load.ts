// Ported from legacy/Embroidery-Maker.html wLoadFile (the original MVP, GPL-3.0-or-later)
// Reads a chosen photo into the working size the wizard cuts out and traces.

/** The longest side of the working photo, in pixels (legacy WORK). */
export const WORK = 800;

export type LoadError = 'not-image' | 'cant-open';

export interface LoadedPicture {
  /** RGB, 3 bytes per pixel, row-major. */
  rgb: Uint8ClampedArray;
  w: number;
  h: number;
}

/** Decode `file`, scale it so its longest side is at most WORK, and lay it on white. */
export async function loadPicture(file: File): Promise<LoadedPicture> {
  if (file.type && !file.type.startsWith('image/')) throw 'not-image' satisfies LoadError;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw 'cant-open' satisfies LoadError;
  }
  try {
    const sc = Math.min(1, WORK / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * sc));
    const h = Math.max(1, Math.round(bmp.height * sc));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const cx = c.getContext('2d');
    if (!cx) throw 'cant-open' satisfies LoadError;
    cx.fillStyle = '#fff';
    cx.fillRect(0, 0, w, h);
    cx.drawImage(bmp, 0, 0, w, h);
    const d = cx.getImageData(0, 0, w, h).data;
    const rgb = new Uint8ClampedArray(3 * w * h);
    for (let i = 0; i < w * h; i++) {
      rgb[3 * i] = d[4 * i] as number;
      rgb[3 * i + 1] = d[4 * i + 1] as number;
      rgb[3 * i + 2] = d[4 * i + 2] as number;
    }
    return { rgb, w, h };
  } finally {
    bmp.close?.();
  }
}
