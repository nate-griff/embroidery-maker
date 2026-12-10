// the 76 legacy fonts (legacy FONTS), shipped as WOFF2 files under apps/web/public/fonts/legacy with a
// licence text each. The data is catalog.json, written by scripts/build-legacy-fonts.ts; the
// JSON is checked once at module load, so a bad edit fails loudly instead of misleading the UI.
import { InvalidPlanError } from '../errors';
import raw from './catalog.json';

export type LegacyFontCat = 'bold' | 'fun' | 'classic' | 'script' | 'hand' | 'theme';

/** Limb widths in em (p10, p50, p90); null until they are measured. */
export interface LegacyFontMetrics {
  thinEm: number;
  medEm: number;
  thickEm: number;
}

export interface LegacyFontEntry {
  id: string;
  label: string;
  cat: LegacyFontCat;
  weight: number;
  /** The CSS family name, `EM <id>`. */
  fam: string;
  licence: 'OFL-1.1' | 'Apache-2.0';
  /** Legacy flagged this font as thin (it gets a larger minimum size). */
  legacyThin: boolean;
  /** `fonts/legacy/<id>.woff2`, relative to the site root. */
  file: string;
  /** `fonts/legacy/LICENSES/<id>.txt`, relative to the site root. */
  licenceFile: string;
  metrics: LegacyFontMetrics | null;
  review: 'unreviewed' | 'good' | 'ok' | 'hidden';
}

const CAT_IDS: readonly LegacyFontCat[] = ['bold', 'fun', 'classic', 'script', 'hand', 'theme'];
const LICENCES = ['OFL-1.1', 'Apache-2.0'];
const REVIEWS = ['unreviewed', 'good', 'ok', 'hidden'];

function bad(what: string): never {
  throw new InvalidPlanError(`legacy font catalog: ${what}`);
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(o: Record<string, unknown>, k: string, where: string): string {
  const v = o[k];
  if (typeof v !== 'string' || v === '') bad(`${where}.${k} must be a non-empty string`);
  return v;
}

function num(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) bad(`${what} must be a finite number`);
  return v;
}

function parseMetrics(v: unknown, where: string): LegacyFontMetrics | null {
  if (v === null) return null;
  if (!isObj(v)) bad(`${where}.metrics must be null or an object`);
  return {
    thinEm: num(v.thinEm, `${where}.metrics.thinEm`),
    medEm: num(v.medEm, `${where}.metrics.medEm`),
    thickEm: num(v.thickEm, `${where}.metrics.thickEm`),
  };
}

function parse(data: unknown): {
  cats: readonly { id: LegacyFontCat; label: string }[];
  fonts: readonly LegacyFontEntry[];
} {
  if (!isObj(data) || !Array.isArray(data.cats) || !Array.isArray(data.fonts)) {
    bad('expected { cats, fonts }');
  }
  const cats = data.cats.map((c: unknown, i) => {
    if (!isObj(c)) bad(`cats[${i}] must be an object`);
    const id = str(c, 'id', `cats[${i}]`);
    if (!CAT_IDS.includes(id as LegacyFontCat)) bad(`cats[${i}].id "${id}" is unknown`);
    return { id: id as LegacyFontCat, label: str(c, 'label', `cats[${i}]`) };
  });
  const seen = new Set<string>();
  const fonts = data.fonts.map((f: unknown, i) => {
    const where = `fonts[${i}]`;
    if (!isObj(f)) bad(`${where} must be an object`);
    const id = str(f, 'id', where);
    if (!/^[a-z0-9-]+$/.test(id)) bad(`${where}.id "${id}" is not a slug`);
    if (seen.has(id)) bad(`duplicate id "${id}"`);
    seen.add(id);
    const cat = str(f, 'cat', where);
    if (!cats.some((c) => c.id === cat)) bad(`${where}.cat "${cat}" is not a category`);
    const licence = str(f, 'licence', where);
    if (!LICENCES.includes(licence)) bad(`${where}.licence "${licence}" is unknown`);
    const review = str(f, 'review', where);
    if (!REVIEWS.includes(review)) bad(`${where}.review "${review}" is unknown`);
    if (typeof f.legacyThin !== 'boolean') bad(`${where}.legacyThin must be a boolean`);
    const entry: LegacyFontEntry = {
      id,
      label: str(f, 'label', where),
      cat: cat as LegacyFontCat,
      weight: num(f.weight, `${where}.weight`),
      fam: str(f, 'fam', where),
      licence: licence as LegacyFontEntry['licence'],
      legacyThin: f.legacyThin,
      file: str(f, 'file', where),
      licenceFile: str(f, 'licenceFile', where),
      metrics: parseMetrics(f.metrics, where),
      review: review as LegacyFontEntry['review'],
    };
    if (entry.fam !== `EM ${id}`) bad(`${where}.fam must be "EM ${id}"`);
    if (entry.file !== `fonts/legacy/${id}.woff2`)
      bad(`${where}.file must be fonts/legacy/${id}.woff2`);
    if (entry.licenceFile !== `fonts/legacy/LICENSES/${id}.txt`) {
      bad(`${where}.licenceFile must be fonts/legacy/LICENSES/${id}.txt`);
    }
    return entry;
  });
  return { cats, fonts };
}

const parsed = parse(raw);

/** The categories in legacy `FONT_CATS` order, with legacy labels. */
export const LEGACY_FONT_CATS: readonly { id: LegacyFontCat; label: string }[] = parsed.cats;
/** All 76 fonts in legacy `FONTS` order. */
export const LEGACY_FONTS: readonly LegacyFontEntry[] = parsed.fonts;

const byId = new Map(LEGACY_FONTS.map((f) => [f.id, f]));

export function legacyFont(id: string): LegacyFontEntry | undefined {
  return byId.get(id);
}
