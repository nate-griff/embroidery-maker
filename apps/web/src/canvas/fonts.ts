// Ported from legacy/Embroidery-Maker.html FONTS, fontCSS (the original MVP, GPL-3.0-or-later)
import { fontFamilyOf, legacyFont, type LoadedFont } from '@em/engine';
import { loadInkstitchFont } from '../fonts/load';
import { bumpFontEpoch } from './fontEpoch';

/** The Stage 7 face, still the fallback for unknown ids and for any font that has not loaded. */
export const FONTS_STAGE7 = { fredoka: { fam: 'EM fredoka', weight: 700 } } as const;
const FALLBACK = FONTS_STAGE7.fredoka;

/**
 * The canvas font string at 100px, as legacy `fontCSS`: a legacy font's own family and weight from
 * the catalog. An unknown id, or an Ink/Stitch one (drawn from its letter shapes, not a face),
 * keeps the Fredoka string, which is what measuring fallbacks use.
 */
export function fontCSS(id: string): string {
  const f = fontFamilyOf(id) === 'legacy' ? (legacyFont(id) ?? FALLBACK) : FALLBACK;
  return `${f.weight} 100px "${f.fam}", "Arial Black", Arial, sans-serif`;
}

const loads = new Map<string, Promise<boolean>>();
const inkLoaded = new Map<string, LoadedFont>();

/** An Ink/Stitch font, once `ensureFont` has loaded it. */
export function inkFont(id: string): LoadedFont | undefined {
  return inkLoaded.get(id);
}

async function loadFace(id: string): Promise<boolean> {
  try {
    if (fontFamilyOf(id) === 'inkstitch') {
      inkLoaded.set(id, await loadInkstitchFont(id));
    } else {
      const e = legacyFont(id) ?? legacyFont('fredoka');
      const f = e ?? {
        fam: FALLBACK.fam,
        weight: FALLBACK.weight,
        file: 'fonts/legacy/fredoka.woff2',
      };
      const ff = new FontFace(f.fam, `url(${import.meta.env.BASE_URL}${f.file})`, {
        weight: String(f.weight),
      });
      document.fonts.add(ff);
      try {
        await ff.load();
      } catch (e) {
        // #72: a face that failed stays in document.fonts as an error entry; take it out, so the
        // retry (load() forgets the failure) adds one fresh face instead of a second copy.
        document.fonts.delete(ff);
        throw e;
      }
    }
    bumpFontEpoch(); // layouts measured in the fallback face are stale now
    return true;
  } catch {
    return false; // the fallback stack draws instead
  }
}

/** Test-only: forget every loaded font so a test starts from an unloaded state. */
export function resetFontsForTest(): void {
  loads.clear();
  inkLoaded.clear();
}

function load(id: string): Promise<boolean> {
  // an id with no font of its own loads the Fredoka file, once
  const key = fontFamilyOf(id) === undefined ? 'fredoka' : id;
  let p = loads.get(key);
  if (!p) {
    p = loadFace(key).then((ok) => {
      if (!ok) loads.delete(key); // a failed load is tried again next time
      return ok;
    });
    loads.set(key, p);
  }
  return p;
}

/** Load the font once (on demand). Never rejects: text just draws in the fallback face. */
export async function ensureFont(id: string): Promise<void> {
  await load(id);
}

/** Load several fonts; `false` if any failed. Never rejects. */
export async function ensureFonts(ids: string[]): Promise<boolean> {
  const ok = await Promise.all(ids.map(load));
  return ok.every(Boolean);
}
