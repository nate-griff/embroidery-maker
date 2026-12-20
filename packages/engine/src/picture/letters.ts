// Ported from legacy/Embroidery-Maker.html GLYPH_CHARS, GN, normGlyph, dilateBits, glyphScores, CASE_PAIRS, analyzeTrace, buildTraceObjects (the original MVP, GPL-3.0-or-later)
//
// Tracing a simplified picture into editable shapes and recognised letters (plan ruling R10). The
// glyph table (every legacy font's letters on a 24 x 24 grid) comes from the caller, because drawing it
// needs a canvas; everything else is pure. Matching scores a region against every table entry,
// regions of letter size and shape are grouped into rows, joined (the dot of an i), split (letters
// that touch), checked for digit look-alikes and turned into words with a confidence.
import type { ClearUnder, ShapeObject, TextObject } from '../design/types';
import { placeText, type PlacementMeasurer } from '../legacyfonts/textPlacement';
import type { RGB } from '../plan/types';
import { runSteps, valueComponents, simplifyPath } from './raster';
import { traceRings } from './trace';

export const GLYPH_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789&';
/** Side of the square grid a letter is scaled into so letters of any size compare. */
export const GN = 24;
/** Letters whose capital and small form differ only in size; the row decides which. */
export const CASE_PAIRS = 'cosuvwxzkp';

/** One letter of one font on the grid. */
export interface GlyphEntry {
  font: string;
  ch: string;
  /** GN x GN cells, 1 = ink. */
  bits: Uint8Array;
  /** Width over height of the letter's ink box. */
  aspect: number;
}

/** x0, y0, x1, y1, inclusive pixel box. */
export type Box4 = [number, number, number, number];
type P2 = [number, number];

/** Scale a shape into the GN grid (keeping its proportions), reading pixels through `test`. */
export function normGlyphWith(
  test: (x: number, y: number) => boolean,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): { bits: Uint8Array; aspect: number } {
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const sc = GN / Math.max(bw, bh);
  const ox = (GN - bw * sc) / 2;
  const oy = (GN - bh * sc) / 2;
  const bits = new Uint8Array(GN * GN);
  for (let cy = 0; cy < GN; cy++) {
    for (let cx = 0; cx < GN; cx++) {
      let n = 0;
      for (let sy = 0; sy < 3; sy++) {
        for (let sx = 0; sx < 3; sx++) {
          const px = x0 + Math.floor((cx + (sx + 0.5) / 3 - ox) / sc);
          const py = y0 + Math.floor((cy + (sy + 0.5) / 3 - oy) / sc);
          if (px >= x0 && py >= y0 && px <= x1 && py <= y1 && test(px, py)) n++;
        }
      }
      bits[cy * GN + cx] = n >= 5 ? 1 : 0;
    }
  }
  return { bits, aspect: bw / bh };
}

/** `normGlyphWith` on a w x h 0/1 mask and a box inside it. */
export function normGlyph(
  mask: ArrayLike<number>,
  w: number,
  h: number,
  box: Box4,
): { bits: Uint8Array; aspect: number } {
  void h;
  return normGlyphWith((x, y) => !!mask[y * w + x], box[0], box[1], box[2], box[3]);
}

function dilateBits(b: Uint8Array): Uint8Array {
  const o = new Uint8Array(GN * GN);
  for (let y = 0; y < GN; y++) {
    for (let x = 0; x < GN; x++) {
      if (!b[y * GN + x]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const X = x + dx;
          const Y = y + dy;
          if (X >= 0 && Y >= 0 && X < GN && Y < GN) o[Y * GN + X] = 1;
        }
      }
    }
  }
  return o;
}

const entryCache = new WeakMap<GlyphEntry, { dil: Uint8Array; n: number }>();
function extra(d: GlyphEntry): { dil: Uint8Array; n: number } {
  let e = entryCache.get(d);
  if (!e) {
    let n = 0;
    for (let i = 0; i < d.bits.length; i++) n += d.bits[i] as number;
    e = { dil: dilateBits(d.bits), n };
    entryCache.set(d, e);
  }
  return e;
}

export interface GlyphScore {
  font: string;
  ch: string;
  /** 0.45 x overlap + 0.55 x F against the dilated glyph, times the aspect penalty. */
  score: number;
  /** Plain overlap times the aspect penalty (the strict one confidence uses). */
  iou: number;
}

/** Score a shape against every (font, letter): overlap of the two grids, less a penalty if proportions differ. */
export function glyphScores(
  bits: Uint8Array,
  aspect: number,
  db: readonly GlyphEntry[],
): GlyphScore[] {
  const gd = dilateBits(bits);
  let ga = 0;
  for (let i = 0; i < GN * GN; i++) ga += bits[i] as number;
  return db.map((d) => {
    const { dil, n } = extra(d);
    let inter = 0;
    let uni = 0;
    let p = 0;
    let r = 0;
    for (let i = 0; i < GN * GN; i++) {
      const a = bits[i] as number;
      const b = d.bits[i] as number;
      inter += a & b;
      uni += a | b;
      p += a & (dil[i] as number);
      r += b & (gd[i] as number);
    }
    const iou = uni ? inter / uni : 0;
    const P = ga ? p / ga : 0;
    const R = n ? r / n : 0;
    const F = P + R ? (2 * P * R) / (P + R) : 0;
    const pen = Math.exp(-1.6 * Math.abs(Math.log(aspect / d.aspect)));
    return { font: d.font, ch: d.ch, score: (0.45 * iou + 0.55 * F) * pen, iou: iou * pen };
  });
}

export interface TraceFontScore {
  font: string;
  score: number;
}

export interface TraceWord {
  text: string;
  /** The best matching font id. */
  font: string;
  /** Up to four fonts, best first. */
  fonts: TraceFontScore[];
  color: RGB;
  /** x0, y0, x1, y1 in picture pixels, inclusive. */
  box: Box4;
  /** Mean strict overlap of its letters; 0.8 and up is a word to trust. */
  conf: number;
  /** Indices into `shapes` of the regions the letters came from. */
  comps: number[];
}

export interface TraceShape {
  color: RGB;
  /** Closed rings (outer edge and holes) in picture pixels along the pixel edges, simplified. */
  rings: P2[][];
  /** The rings before simplifying, so the detail slider need not trace again. */
  raw?: P2[][];
  box: Box4;
}

export interface TraceAnalysis {
  /** Words in reading order. */
  words: TraceWord[];
  /** Every region, biggest first (at most 400). */
  shapes: TraceShape[];
  /** More than 400 regions were found and the smallest were dropped. */
  tooMany: boolean;
  smooth: boolean;
}

export interface TraceOptions {
  /** Douglas-Peucker tolerance in picture pixels. */
  eps: number;
  /** Draw the shapes as smooth curves. */
  smooth: boolean;
}

interface Comp {
  k: number;
  box: Box4;
  size: number;
  val: number;
  raw: P2[][];
}

/** The regions of a picture and where letters might be, before any matching. */
export interface TracePrep {
  w: number;
  h: number;
  palette: readonly RGB[];
  id: Int32Array;
  comps: Comp[];
  rows: { h: number; bot: number; mid: number; items: Comp[] }[];
  tooMany: boolean;
  /** Some region is the size and shape of a letter, so the glyph table is worth building. */
  hasLetters: boolean;
}

const MAX_COMPS = 400;

function simplifyRing(ring: P2[], eps: number): P2[] {
  if (ring.length < 8) return ring;
  const s = simplifyPath([...ring, ring[0] as P2], eps);
  s.pop();
  return s.length >= 3 ? s : ring;
}

function styleShapes(items: { color: RGB; raw: P2[][]; box: Box4 }[], eps: number): TraceShape[] {
  return items.map((c) => ({
    color: c.color,
    raw: c.raw,
    rings: c.raw.map((r) => simplifyRing(r, eps)),
    box: c.box,
  }));
}

/** Find the regions of the picture and group the letter-like ones into rows (legacy analyzeTrace, before matching). */
export function prepareTrace(
  labels: Int32Array,
  w: number,
  h: number,
  palette: readonly RGB[],
): TracePrep {
  return runSteps(prepareTraceSteps(labels, w, h, palette));
}

/**
 * `prepareTrace` in steps: the generator stops after finding the regions and before tracing each
 * one, so the page can drive it between frames (#126, from #110). The result is the same however it
 * is driven.
 */
export function* prepareTraceSteps(
  labels: Int32Array,
  w: number,
  h: number,
  palette: readonly RGB[],
): Generator<void, TracePrep, void> {
  const N = w * h;
  const cc = valueComponents(labels, w);
  yield;
  const minArea = Math.max(10, Math.round(N * 0.00012));
  const boxes: Box4[] = Array.from({ length: cc.n }, () => [w, h, -1, -1] as Box4);
  for (let i = 0; i < N; i++) {
    const b = boxes[cc.id[i] as number] as Box4;
    const x = i % w;
    const y = (i - x) / w;
    if (x < b[0]) b[0] = x;
    if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x;
    if (y > b[3]) b[3] = y;
  }
  let comps: Comp[] = [];
  for (let k = 0; k < cc.n; k++) {
    if ((cc.vals[k] as number) >= 0 && (cc.sizes[k] as number) >= minArea) {
      comps.push({
        k,
        box: boxes[k] as Box4,
        size: cc.sizes[k] as number,
        val: cc.vals[k] as number,
        raw: [],
      });
    }
  }
  comps.sort((a, b) => b.size - a.size);
  const tooMany = comps.length > MAX_COMPS;
  comps = comps.slice(0, MAX_COMPS);
  yield;
  for (const c of comps) {
    yield;
    const bw = c.box[2] - c.box[0] + 1;
    const bh = c.box[3] - c.box[1] + 1;
    const m = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        if (cc.id[(c.box[1] + y) * w + c.box[0] + x] === c.k) m[y * bw + x] = 1;
      }
    }
    c.raw = traceRings(m, bw, bh).map((r) => r.map(([x, y]): P2 => [x + c.box[0], y + c.box[1]]));
  }

  // Letter candidates: letter-sized, letter-shaped regions, grouped into rows.
  const cand = comps.filter((c) => {
    const bw = c.box[2] - c.box[0] + 1;
    const bh = c.box[3] - c.box[1] + 1;
    const fill = c.size / (bw * bh);
    return bh >= 10 && bw / bh > 0.08 && bw / bh < 1.9 && fill > 0.1 && fill < 0.92;
  });
  cand.sort((a, b) => a.box[0] - b.box[0]);
  // Rows: letters that sit on the same line (same bottom edge or same middle) and are of similar height.
  const rows: TracePrep['rows'] = [];
  for (const c of cand) {
    const ch = c.box[3] - c.box[1] + 1;
    const bot = c.box[3];
    const mid = (c.box[1] + c.box[3]) / 2;
    let row: TracePrep['rows'][number] | null = null;
    let bestD = Infinity;
    for (const r of rows) {
      if (ch > r.h * 1.75 || ch < r.h * 0.55) continue;
      const d = Math.min(Math.abs(bot - r.bot), Math.abs(mid - r.mid) * 1.3);
      if (d < r.h * 0.22 && d < bestD) {
        bestD = d;
        row = r;
      }
    }
    if (!row) {
      row = { h: ch, bot, mid, items: [] };
      rows.push(row);
    }
    row.items.push(c);
    const hs = row.items.map((q) => q.box[3] - q.box[1] + 1).sort((a, b) => a - b);
    const bs = row.items.map((q) => q.box[3]).sort((a, b) => a - b);
    row.h = hs[hs.length >> 1] as number;
    row.bot = bs[bs.length >> 1] as number;
    row.mid = row.bot - row.h / 2;
  }
  return {
    w,
    h,
    palette,
    id: cc.id,
    comps,
    rows,
    tooMany,
    hasLetters: rows.some((r) => r.items.length > 0),
  };
}

interface Scored {
  ch: string;
  score: number;
  iou: number;
  scores: GlyphScore[];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  parts: Comp[];
}

interface Piece {
  parts: Comp[];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Read the letters of every row with the glyph table `db` (legacy analyzeTrace, the matching half). */
export function analyzePrepared(
  prep: TracePrep,
  db: readonly GlyphEntry[],
  opts: TraceOptions,
): TraceAnalysis {
  const steps = analyzeSteps(prep, db, opts);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * `analyzePrepared` one letter at a time: the generator stops before each letter it scores against
 * the glyph table and returns the analysis at the end. The page drives it between frames, so a big,
 * text-heavy photo never freezes the screen (#87, #110); the result is the same however it is driven.
 */
export function* analyzeSteps(
  prep: TracePrep,
  db: readonly GlyphEntry[],
  opts: TraceOptions,
): Generator<void, TraceAnalysis, void> {
  const { w, id, comps, palette } = prep;
  const shapes = styleShapes(
    comps.map((c) => ({ color: palette[c.val] as RGB, raw: c.raw, box: c.box })),
    opts.eps,
  );
  const index = new Map<number, number>();
  comps.forEach((c, i) => index.set(c.k, i));
  const words: TraceWord[] = [];
  if (db.length) {
    for (const row of prep.rows) {
      // Join pieces that sit above each other (the dot of an i, accents).
      const glyphs: Piece[] = [];
      for (const c of row.items.slice().sort((a, b) => a.box[0] - b.box[0])) {
        const g = glyphs[glyphs.length - 1];
        if (g) {
          const ov = Math.min(g.x1, c.box[2]) - Math.max(g.x0, c.box[0]);
          if (ov > 0.6 * Math.min(g.x1 - g.x0, c.box[2] - c.box[0])) {
            g.parts.push(c);
            g.x0 = Math.min(g.x0, c.box[0]);
            g.x1 = Math.max(g.x1, c.box[2]);
            g.y0 = Math.min(g.y0, c.box[1]);
            g.y1 = Math.max(g.y1, c.box[3]);
            continue;
          }
        }
        glyphs.push({ parts: [c], x0: c.box[0], x1: c.box[2], y0: c.box[1], y1: c.box[3] });
      }
      const lineH = Math.max(...glyphs.map((g) => g.y1 - g.y0 + 1));
      // Score one glyph (optionally only the columns xa..xb of it).
      const scoreGlyph = (g: Piece, xa: number, xb: number): Scored | null => {
        const ks = new Set(g.parts.map((p) => p.k));
        const inG = (x: number, y: number): boolean =>
          x >= xa && x <= xb && ks.has(id[y * w + x] as number);
        let y0 = g.y1;
        let y1 = g.y0;
        let x0 = xb;
        let x1 = xa;
        for (let y = g.y0; y <= g.y1; y++) {
          for (let x = xa; x <= xb; x++) {
            if (inG(x, y)) {
              if (y < y0) y0 = y;
              if (y > y1) y1 = y;
              if (x < x0) x0 = x;
              if (x > x1) x1 = x;
            }
          }
        }
        if (x1 < x0) return null;
        const ng = normGlyphWith(inG, x0, y0, x1, y1);
        const sc = glyphScores(ng.bits, ng.aspect, db);
        const byChar = new Map<string, GlyphScore>();
        for (const s of sc) {
          const b = byChar.get(s.ch);
          if (!b || s.score > b.score) byChar.set(s.ch, s);
        }
        const best = [...byChar.values()].sort((a, b) => b.score - a.score)[0] as GlyphScore;
        let ch = best.ch;
        // Same shape upper/lower case: decide by height in the row.
        if (CASE_PAIRS.includes(ch.toLowerCase()))
          ch = y1 - y0 + 1 < lineH * 0.8 ? ch.toLowerCase() : ch.toUpperCase();
        return { ch, score: best.score, iou: best.iou, scores: sc, x0, x1, y0, y1, parts: g.parts };
      };
      const out: Scored[] = [];
      for (const g of glyphs) {
        yield;
        const whole = scoreGlyph(g, g.x0, g.x1);
        if (!whole) continue;
        // Letters that touch (like "Ad" or "re"): try cutting at the thinnest column and keep it if both halves read better.
        const gw = g.x1 - g.x0 + 1;
        const gh = g.y1 - g.y0 + 1;
        const wideOK = 'MW'.includes(whole.ch)
          ? gw > gh * 1.3
          : 'mw'.includes(whole.ch)
            ? gw > gh * 1.7
            : gw > gh * 0.85;
        if (wideOK) {
          const ks = new Set(g.parts.map((p) => p.k));
          let bestX = -1;
          let bestC = Infinity;
          for (let x = g.x0 + Math.round(gw * 0.28); x <= g.x1 - Math.round(gw * 0.28); x++) {
            let n = 0;
            for (let y = g.y0; y <= g.y1; y++) if (ks.has(id[y * w + x] as number)) n++;
            if (n < bestC) {
              bestC = n;
              bestX = x;
            }
          }
          if (bestX > 0) {
            const a = scoreGlyph(g, g.x0, bestX);
            const b = scoreGlyph(g, bestX + 1, g.x1);
            if (a && b && (a.iou + b.iou) / 2 > whole.iou + 0.06) {
              out.push(a, b);
              continue;
            }
          }
        }
        out.push(whole);
      }
      if (!out.length) continue;
      // In a word that's mostly letters, prefer letters over look-alike numbers (s/5, o/0, l/1), and the reverse.
      const isDigit = (ch: string): boolean => /[0-9]/.test(ch);
      const digits = out.filter((g) => isDigit(g.ch)).length;
      const wantDigits = digits > out.length / 2;
      for (const g of out) {
        if (isDigit(g.ch) === wantDigits || g.ch === '&') continue;
        const alt = g.scores
          .filter((q) => isDigit(q.ch) === wantDigits)
          .sort((a, b) => b.score - a.score)[0];
        if (alt && alt.score > g.score * 0.85) {
          let ch = alt.ch;
          if (CASE_PAIRS.includes(ch.toLowerCase()))
            ch = g.y1 - g.y0 + 1 < lineH * 0.8 ? ch.toLowerCase() : ch.toUpperCase();
          g.ch = ch;
          g.score = alt.score;
          g.iou = alt.iou;
        }
      }
      // Confidence uses plain overlap (strict), so blobs that only loosely resemble letters are left as shapes.
      const conf = out.reduce((a, g) => a + g.iou, 0) / out.length;
      if (conf < 0.6 || (out.length === 1 && conf < 0.66)) continue;
      let text = '';
      out.forEach((g, i) => {
        if (i && g.x0 - (out[i - 1] as Scored).x1 > lineH * 0.42) text += ' ';
        text += g.ch;
      });
      // Rank fonts by how well they match these letters.
      const fontScore: Record<string, number> = {};
      for (const g of out) {
        const perFont: Record<string, number> = {};
        for (const s of g.scores) {
          if (s.ch === g.ch || s.ch.toLowerCase() === g.ch.toLowerCase())
            perFont[s.font] = Math.max(perFont[s.font] ?? 0, s.score);
        }
        for (const f in perFont)
          fontScore[f] = (fontScore[f] ?? 0) + (perFont[f] as number) / out.length;
      }
      const fonts = Object.entries(fontScore)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([font, score]) => ({ font, score }));
      const best = fonts[0];
      if (!best) continue;
      const counts: Record<number, number> = {};
      for (const g of out) for (const p of g.parts) counts[p.val] = (counts[p.val] ?? 0) + p.size;
      const val = +(Object.entries(counts).sort((a, b) => b[1] - a[1])[0] as [string, number])[0];
      const used = new Set<number>();
      for (const g of out) for (const p of g.parts) used.add(index.get(p.k) as number);
      words.push({
        text,
        fonts,
        font: best.font,
        conf,
        comps: [...used],
        box: [
          Math.min(...out.map((g) => g.x0)),
          Math.min(...out.map((g) => g.y0)),
          Math.max(...out.map((g) => g.x1)),
          Math.max(...out.map((g) => g.y1)),
        ],
        color: palette[val] as RGB,
      });
    }
  }
  words.sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
  return { words, shapes, tooMany: prep.tooMany, smooth: opts.smooth };
}

/** Trace a picture into regions and letters in one go. `db` is the glyph table (empty means no letters are read). */
export function analyzeTrace(
  labels: Int32Array,
  w: number,
  h: number,
  palette: readonly RGB[],
  db: readonly GlyphEntry[],
  opts: TraceOptions,
): TraceAnalysis {
  return analyzePrepared(prepareTrace(labels, w, h, palette), db, opts);
}

/** The same analysis with other outline detail and smoothing; reads no letters again. */
export function restyleTrace(a: TraceAnalysis, opts: TraceOptions): TraceAnalysis {
  return {
    ...a,
    smooth: opts.smooth,
    shapes: a.shapes.map((s) => ({
      ...s,
      rings: (s.raw ?? s.rings).map((r) => simplifyRing(r, opts.eps)),
    })),
  };
}

type NewShape = Omit<ShapeObject, 'id'>;
type NewText = Omit<TextObject, 'id'>;

/** Measures a font's text in font units (100 = letter size); the web passes its canvas. */
export type FontMeasure = (font: string) => PlacementMeasurer;

// Without a canvas: a letter is about 0.6 of its size wide.
const roughMeasure: FontMeasure = () => ({ width: (s) => s.length * 60 });

/**
 * Turn the analysis into design objects sized to the hoop: a traced `custom` shape per region that no
 * ticked word used, then a text object per ticked word. `useWords` holds indices into `a.words`.
 */
export function buildTraceObjects(
  a: TraceAnalysis,
  w: number,
  h: number,
  hoop: { w: number; h: number },
  useWords: ReadonlySet<number>,
  measure: FontMeasure = roughMeasure,
): (NewShape | NewText)[] {
  void w;
  void h;
  const ws = a.words.filter((_, i) => useWords.has(i));
  const used = new Set(ws.flatMap((q) => q.comps));
  // Also drop leftover bits inside an accepted word's area (unread letters, dots, outlines, smudges),
  // so nothing blurry is left under the new text. Big shapes the words merely sit on are kept.
  const zones = ws
    .filter((q) => q.text.trim())
    .map((q): Box4 => {
      const p = Math.max(2, (q.box[3] - q.box[1]) * 0.15);
      return [q.box[0] - p, q.box[1] - p, q.box[2] + p, q.box[3] + p];
    });
  const inZone = (b: Box4): boolean =>
    zones.some((z) => {
      const ix = Math.max(0, Math.min(b[2], z[2]) - Math.max(b[0], z[0]));
      const iy = Math.max(0, Math.min(b[3], z[3]) - Math.max(b[1], z[1]));
      const area = (b[2] - b[0] + 1) * (b[3] - b[1] + 1);
      return ix * iy >= 0.6 * area && area <= 1.2 * (z[2] - z[0]) * (z[3] - z[1]);
    });
  const keep = a.shapes.filter((s, i) => !used.has(i) && !inZone(s.box));
  const all = [...keep.map((s) => s.box), ...ws.map((q) => q.box)];
  if (!all.length) return [];
  const G = [
    Math.min(...all.map((b) => b[0])),
    Math.min(...all.map((b) => b[1])),
    Math.max(...all.map((b) => b[2])) + 1,
    Math.max(...all.map((b) => b[3])) + 1,
  ] as Box4;
  const gw = G[2] - G[0];
  const gh = G[3] - G[1];
  let mmW = Math.min(hoop.w, hoop.h) * 0.75;
  if ((mmW * gh) / gw > hoop.h * 0.8) mmW = (hoop.h * 0.8 * gw) / gh;
  const k = mmW / gw;
  const gx = (G[0] + G[2]) / 2;
  const gy = (G[1] + G[3]) / 2;
  const objs: (NewShape | NewText)[] = [];
  for (const s of keep) {
    const [x0, y0, x1, y1] = s.box;
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    const cx = x0 + bw / 2;
    const cy = y0 + bh / 2;
    const rings = s.rings.map((r) =>
      r.map(([x, y]): [number, number] => [(x - cx) / bw, (y - cy) / bh]),
    );
    if (!rings.length) continue;
    objs.push({
      type: 'shape',
      kind: 'custom',
      w: bw * k,
      h: bh * k,
      color: [...s.color] as RGB,
      filled: true,
      outline: false,
      outlineColor: [20, 20, 20],
      outlineW: 2,
      x: (cx - gx) * k,
      y: (cy - gy) * k,
      rot: 0,
      flip: false,
      rings,
      smooth: a.smooth,
      traced: true,
    });
  }
  for (const q of ws) {
    if (!q.text.trim()) continue;
    const t: NewText = {
      type: 'text',
      clearUnder: 'box' satisfies ClearUnder,
      text: q.text,
      font: q.font,
      size: 100,
      color: [...q.color] as RGB,
      arch: 0,
      filled: true,
      outline: false,
      outlineColor: [20, 20, 20],
      outlineW: 1.5,
      shadow: false,
      shadowColor: [20, 20, 20],
      x: 0,
      y: 0,
      rot: 0,
      flip: false,
    };
    const L = placeText(t, measure(q.font));
    const hmm = (q.box[3] - q.box[1] + 1) * k;
    const wmm = (q.box[2] - q.box[0] + 1) * k;
    t.size = Math.max(4, Math.min((100 * hmm) / L.h, (100 * wmm * 1.08) / L.w));
    t.x = ((q.box[0] + q.box[2] + 1) / 2 - gx) * k;
    t.y = ((q.box[1] + q.box[3] + 1) / 2 - gy) * k;
    objs.push(t);
  }
  return objs;
}
