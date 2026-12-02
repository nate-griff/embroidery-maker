// Ported from legacy/Embroidery-Maker.html FONTS (fredoka entry), fontCSS (the original MVP, GPL-3.0-or-later)
import { bumpFontEpoch } from './textLayout';

/** Stage 7 ships one font. Stage 8 adds the rest; until then any other id draws as Fredoka. */
export const FONTS_STAGE7 = { fredoka: { fam: 'EM fredoka', weight: 700 } } as const;
const FALLBACK = FONTS_STAGE7.fredoka;

/** The canvas font string at 100px, as legacy `fontCSS`. */
export function fontCSS(id: string): string {
  const f = Object.hasOwn(FONTS_STAGE7, id)
    ? FONTS_STAGE7[id as keyof typeof FONTS_STAGE7]
    : FALLBACK;
  return `${f.weight} 100px "${f.fam}", "Arial Black", Arial, sans-serif`;
}

const loads = new Map<string, Promise<void>>();

/** Load the font file once (on demand). Never rejects: text just draws in the fallback face. */
export function ensureFont(id: string): Promise<void> {
  const key = Object.hasOwn(FONTS_STAGE7, id) ? id : 'fredoka';
  let p = loads.get(key);
  if (!p) {
    p = (async () => {
      try {
        const f = FONTS_STAGE7.fredoka;
        const ff = new FontFace(f.fam, `url(${import.meta.env.BASE_URL}fonts/legacy/fredoka.woff2)`, {
          weight: String(f.weight),
        });
        document.fonts.add(ff);
        await ff.load();
        bumpFontEpoch(); // layouts measured in the fallback face are stale now
      } catch {
        /* font unavailable: the fallback stack draws instead */
      }
    })();
    loads.set(key, p);
  }
  return p;
}
