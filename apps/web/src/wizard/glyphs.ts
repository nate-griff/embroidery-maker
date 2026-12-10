// Ported from legacy/Embroidery-Maker.html buildGlyphDB (the original MVP, GPL-3.0-or-later)
// The letter table step 4 matches against (plan ruling R10): every legacy font's letters drawn at 60 px
// on a 96 px canvas, once the legacy app's faces have loaded, then scaled onto the engine's 24 x 24 grid. Needs a
// real canvas; tests pass a synthetic table instead of calling this.
import { GLYPH_CHARS, LEGACY_FONTS, normGlyphWith, type GlyphEntry } from '@em/engine';
import { ensureFonts } from '../canvas/fonts';

const S0 = 96;
let built: Promise<GlyphEntry[]> | null = null;

/** Has the table been built this session (so the next trace is quick)? */
export function glyphsBuilt(): boolean {
  return built !== null;
}

async function build(onProgress: (done: number, total: number) => void): Promise<GlyphEntry[]> {
  const total = LEGACY_FONTS.length;
  onProgress(0, total);
  await ensureFonts(LEGACY_FONTS.map((f) => f.id));
  const cv = document.createElement('canvas');
  cv.width = cv.height = S0;
  const c = cv.getContext('2d', { willReadFrequently: true });
  if (!c) throw new Error('2D canvas is not available');
  const db: GlyphEntry[] = [];
  for (let fi = 0; fi < total; fi++) {
    const f = LEGACY_FONTS[fi]!;
    c.font = `${f.weight} 60px "${f.fam}"`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#000';
    for (const ch of GLYPH_CHARS) {
      c.clearRect(0, 0, S0, S0);
      c.fillText(ch, S0 / 2, S0 / 2);
      const d = c.getImageData(0, 0, S0, S0).data;
      let x0 = S0;
      let y0 = S0;
      let x1 = -1;
      let y1 = -1;
      for (let i = 0; i < S0 * S0; i++) {
        if ((d[4 * i + 3] as number) >= 128) {
          const x = i % S0;
          const y = (i / S0) | 0;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
      if (x1 < 0) continue;
      const g = normGlyphWith((x, y) => (d[4 * (y * S0 + x) + 3] as number) >= 128, x0, y0, x1, y1);
      db.push({ font: f.id, ch, bits: g.bits, aspect: g.aspect });
    }
    onProgress(fi + 1, total);
    await new Promise((r) => setTimeout(r, 0));
  }
  return db;
}

/** The letter table, built the first time it is asked for and kept for the session. */
export function buildGlyphDB(
  onProgress: (done: number, total: number) => void,
): Promise<GlyphEntry[]> {
  if (!built) {
    built = build(onProgress);
    built.catch(() => {
      built = null; // try again next time
    });
  } else {
    void built.then(() => onProgress(1, 1));
  }
  return built;
}
