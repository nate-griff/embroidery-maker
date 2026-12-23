// Normalizes a design file's contents into a DesignDoc (schema version 2): every field the engine
// reads present and well-typed, legacy defaults filled in (legacy/Embroidery-Maker.html loadData,
// newText, newShape, mkText, mkShape; the original MVP, GPL-3.0-or-later), unique positive ids, and bitmap
// runs that add up. Throws InvalidDesignError for what cannot be drawn or stitched at all.
import { InvalidDesignError } from '../errors';
import type { RGB } from '../plan/types';
import { DEFAULT_FABRIC, isFabricId } from './fabrics';
import { DEFAULT_HOOP, isHoopId } from './hoops';
import { decodeLabels, encodeLabels, rleLength } from './rle';
import {
  DENSITIES,
  DESIGN_APP,
  DESIGN_VERSION,
  LEGACY_DRAWING_NAME,
  STITCH_CHOICES,
  type DesignDoc,
  type DesignObject,
} from './types';

/** Something the import changed or left out, for the UI to mention. `index` is in the file's list. */
export interface ImportNote {
  code: 'unknown-object' | 'id-replaced' | 'bitmap-repaired' | 'field-dropped' | 'font-replaced';
  index: number;
  /** The object's id in the result (for `unknown-object`, its id in the file, if any). */
  id?: number;
  detail?: string;
  /** `font-replaced`: the text object's id, the font name the file had, and the font used instead. */
  objectId?: number;
  from?: string;
  to?: 'fredoka';
}

/** The largest picture, in pixels, a document may hold (4096 × 4096; the wizard makes far smaller). */
export const MAX_BITMAP_PIXELS = 4096 * 4096;
/** The placeholder for a missing thread colour (as the format writers use, `#808080`). */
const PLACEHOLDER_THREAD: RGB = [128, 128, 128];

/** Legacy's name for a new design (S.name default). */
export const DEFAULT_DESIGN_NAME = 'My design';
/** Legacy's starting pen colour, used when an object has none. */
const DEFAULT_COLOR: RGB = [200, 30, 40];
/** Legacy's outline and shadow colour for new text and shapes. */
const DEFAULT_DARK: RGB = [20, 20, 20];

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const bad = (what: string, index: number): never => {
  throw new InvalidDesignError(`object ${index}: ${what}`);
};

function toRGB(v: unknown): RGB | null {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(isFiniteNum)) return null;
  return v.map((n: number) => Math.min(255, Math.max(0, Math.round(n)))) as RGB;
}
const isPair = (p: unknown): p is [number, number] =>
  Array.isArray(p) && p.length === 2 && p.every(isFiniteNum);
const isPairs = (v: unknown): v is [number, number][] => Array.isArray(v) && v.every(isPair);
/** -0 becomes 0: JSON writes -0 as 0, so a document must not hold it or it would not round-trip. */
const noNegZero = (n: number): number => (n === 0 ? 0 : n);
/** A deep copy of a JSON value with every -0 made 0, so the document shares nothing with its input. */
function clean(v: unknown): unknown {
  if (typeof v === 'number') return noNegZero(v);
  if (Array.isArray(v)) return v.map(clean);
  if (isRecord(v)) {
    const out: Rec = {};
    for (const k of Object.keys(v)) out[k] = clean(v[k]);
    return out;
  }
  return v;
}

/** Keys the engine reads, per type; other keys are kept as they are, `_` keys are dropped. */
function common(o: Rec, index: number): Rec {
  const out: Rec = {};
  for (const k of Object.keys(o)) if (k[0] !== '_') out[k] = clean(o[k]);
  for (const k of ['x', 'y']) {
    if (!isFiniteNum(o[k])) bad(`${k} is not a number`, index);
    out[k] = noNegZero(o[k] as number);
  }
  if (o.rot === undefined) out.rot = 0;
  else if (!isFiniteNum(o.rot)) bad('rot is not a number', index);
  else out.rot = noNegZero(o.rot);
  for (const k of ['flip', 'hidden'])
    if (o[k] !== undefined && typeof o[k] !== 'boolean') delete out[k];
  if (o.stitch !== undefined && !STITCH_CHOICES.includes(o.stitch as never)) delete out.stitch;
  if (o.density !== undefined && !DENSITIES.includes(o.density as never)) delete out.density;
  return out;
}

const positive = (o: Rec, k: string, index: number) => {
  if (!isFiniteNum(o[k]) || o[k] <= 0) bad(`${k} is not a positive number`, index);
};
const colour = (out: Rec, k: string, fallback: RGB) => {
  out[k] = toRGB(out[k]) ?? [...fallback];
};
const flag = (out: Rec, k: string, fallback: boolean) => {
  if (typeof out[k] !== 'boolean') out[k] = fallback;
};
const num = (out: Rec, k: string, fallback: number) => {
  if (!isFiniteNum(out[k])) out[k] = fallback;
};
const optionalNum = (out: Rec, k: string) => {
  if (out[k] !== undefined && !isFiniteNum(out[k])) delete out[k];
};
/** A width or radius: finite and not negative. */
const width = (out: Rec, k: string, fallback: number) => {
  if (!isFiniteNum(out[k]) || out[k] < 0) out[k] = fallback;
};
const optionalWidth = (out: Rec, k: string) => {
  if (out[k] !== undefined && !(isFiniteNum(out[k]) && out[k] >= 0)) delete out[k];
};

function text(o: Rec, index: number): Rec {
  const out = common(o, index);
  positive(o, 'size', index);
  if (typeof out.text !== 'string') out.text = '';
  if (typeof out.font !== 'string' || !out.font) out.font = 'fredoka';
  colour(out, 'color', DEFAULT_COLOR);
  num(out, 'arch', 0);
  flag(out, 'filled', true);
  flag(out, 'outline', false);
  colour(out, 'outlineColor', DEFAULT_DARK);
  width(out, 'outlineW', 1.5);
  flag(out, 'shadow', false);
  colour(out, 'shadowColor', DEFAULT_DARK);
  optionalNum(out, 'spacing');
  optionalWidth(out, 'radius');
  if (
    out.clearUnder !== undefined &&
    !['box', 'letters', 'keep'].includes(out.clearUnder as string)
  )
    delete out.clearUnder;
  if (out.fontColors !== undefined && typeof out.fontColors !== 'boolean') delete out.fontColors;
  return out;
}

function shape(o: Rec, index: number, notes: ImportNote[]): Rec {
  const out = common(o, index);
  positive(o, 'w', index);
  positive(o, 'h', index);
  if (typeof o.kind !== 'string' || !o.kind) bad('shape has no kind', index);
  colour(out, 'color', DEFAULT_COLOR);
  flag(out, 'filled', true);
  flag(out, 'outline', false);
  colour(out, 'outlineColor', DEFAULT_DARK);
  width(out, 'outlineW', 2);
  const ring = (v: unknown) => isPairs(v) && v.length >= 3;
  const drop = (k: string) => {
    delete out[k];
    notes.push({ code: 'field-dropped', index, detail: k });
  };
  if (out.pts !== undefined && !ring(out.pts)) drop('pts');
  if (
    out.rings !== undefined &&
    !(Array.isArray(out.rings) && out.rings.length && out.rings.every(ring))
  )
    drop('rings');
  // A pen or traced shape is nothing but its points: without them it cannot be drawn or stitched.
  if (out.kind === 'custom' && out.pts === undefined && out.rings === undefined)
    bad('custom shape has no points', index);
  if (out.inner !== undefined && !(isFiniteNum(out.inner) && out.inner > 0 && out.inner < 1))
    delete out.inner;
  for (const k of ['smooth', 'traced'])
    if (out[k] !== undefined && typeof out[k] !== 'boolean') delete out[k];
  return out;
}

function bitmap(o: Rec, index: number, notes: ImportNote[]): Rec {
  const out = common(o, index);
  for (const k of ['w', 'h'])
    if (!Number.isInteger(o[k]) || (o[k] as number) < 1) bad(`${k} is not a whole number`, index);
  positive(o, 'mmW', index);
  if (!Array.isArray(o.palette)) bad('palette is not a list', index);
  out.palette = (o.palette as unknown[]).map((c) => toRGB(c) ?? bad('palette colour', index));
  const n = (o.w as number) * (o.h as number);
  if (n > MAX_BITMAP_PIXELS) bad('picture is too big', index);
  const len = rleLength(o.labels);
  if (len < 0) bad('labels are not runs', index);
  const runs = o.labels as number[];
  for (let i = 0; i < runs.length; i += 2)
    if (runs[i]! >= (out.palette as RGB[]).length) bad('label outside the palette', index);
  if (len !== n) {
    out.labels = encodeLabels(decodeLabels(o.labels as number[], n));
    notes.push({ code: 'bitmap-repaired', index });
  } else out.labels = [...(o.labels as number[])];
  // The Drawing's marker (#110); a file from before it knew the Drawing only by its name.
  if (out.drawing === undefined && out.name === LEGACY_DRAWING_NAME) out.drawing = true;
  else if (typeof out.drawing !== 'boolean') delete out.drawing;
  return out;
}

function stitches(o: Rec, index: number): Rec {
  const out = common(o, index);
  const d = o.data;
  if (!Array.isArray(d) || d.length % 3 || !d.every(isFiniteNum))
    bad('data is not x, y, code triples', index);
  for (let i = 2; i < (d as number[]).length; i += 3) {
    const c = (d as number[])[i]!;
    if (!Number.isInteger(c) || c < 0 || c > 3) bad('unknown stitch code', index);
  }
  if (!Array.isArray(o.colors)) bad('colors is not a list', index);
  const colors = (o.colors as unknown[]).map((c) => toRGB(c) ?? bad('thread colour', index));
  // One colour per block (legacy's reader always gave one); pad a short list with grey.
  let blocks = 1;
  for (let i = 2; i < (d as number[]).length; i += 3) if ((d as number[])[i] === 3) blocks++;
  while (colors.length < blocks) colors.push([...PLACEHOLDER_THREAD]);
  out.colors = colors;
  positive(o, 'baseW', index);
  positive(o, 'baseH', index);
  if (!isFiniteNum(out.scale) || out.scale <= 0) out.scale = 1;
  return out;
}

/** Normalize a file's top-level record (already known to be ours) into a DesignDoc. */
export function normalizeDesign(d: Rec, notes: ImportNote[]): DesignDoc {
  const raw = d.objects === undefined ? [] : d.objects;
  if (!Array.isArray(raw)) throw new InvalidDesignError('objects is not a list');
  const kept: { o: Rec; index: number }[] = [];
  raw.forEach((o: unknown, index) => {
    if (!isRecord(o)) bad('not an object', index);
    const r = o as Rec;
    let out: Rec;
    switch (r.type) {
      case 'text':
        out = text(r, index);
        break;
      case 'shape':
        out = shape(r, index, notes);
        break;
      case 'bitmap':
        out = bitmap(r, index, notes);
        break;
      case 'stitches':
        out = stitches(r, index);
        break;
      default:
        notes.push({
          code: 'unknown-object',
          index,
          ...(Number.isInteger(r.id) ? { id: r.id as number } : {}),
          detail: String(r.type),
        });
        return;
    }
    kept.push({ o: out, index });
  });

  // Ids: keep each valid, unused one (first wins); give the rest the next free numbers.
  const valid = (id: unknown): id is number =>
    typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
  let next = kept.reduce((m, { o }) => (valid(o.id) ? Math.max(m, o.id) : m), 0) + 1;
  const seen = new Set<number>();
  for (const { o, index } of kept) {
    if (!valid(o.id) || seen.has(o.id)) {
      o.id = next++;
      notes.push({ code: 'id-replaced', index, id: o.id as number });
    }
    seen.add(o.id as number);
  }
  // A bitmap or field note names the object's final id.
  for (const n of notes)
    if (n.code === 'bitmap-repaired' || n.code === 'field-dropped')
      n.id = kept.find((k) => k.index === n.index)!.o.id as number;
  // So does a migration's font note, made before the ids were fixed (#64): a duplicate or invalid
  // id was replaced above, so the file's id could name another object or none.
  for (const n of notes) {
    if (n.code !== 'font-replaced') continue;
    const k = kept.find((x) => x.index === n.index);
    if (k) n.objectId = k.o.id as number;
    else delete n.objectId;
  }
  notes.sort((a, b) => a.index - b.index);

  return {
    app: DESIGN_APP,
    v: DESIGN_VERSION,
    name: typeof d.name === 'string' && d.name ? d.name : DEFAULT_DESIGN_NAME,
    hoop: isHoopId(d.hoop) ? d.hoop : DEFAULT_HOOP,
    fabric: isFabricId(d.fabric) ? d.fabric : DEFAULT_FABRIC,
    objects: kept.map(({ o }) => o as unknown as DesignObject),
  };
}
