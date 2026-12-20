// Ported from legacy/Embroidery-Maker.html stampDisc, stampLine, eraseLine, colorIndex, bucketAt, bucketErase and the brush and eraser pointerdown parts (the original MVP, GPL-3.0-or-later)
import { encodeLabels } from '@em/engine';
import { sameRGB } from '../components/format';
import { freezeData } from '../doc/clone';
import {
  isBitmap,
  isShape,
  hoopById,
  type BitmapObject,
  type DesignObject,
  type RGB,
} from '../doc/model';
import { carrySource } from '../state/pictureSources';
import type { EditorActions, EditorState } from '../state/store';
import { strings } from '../strings';
import { decoded, labelCanvas, paintPreview } from './bitmap';
import { hit, toLocal, topHit } from './geometry';
import type { TextMeasurer } from './textLayout';

/** Pixels per mm of a new Drawing (legacy R). */
export const DRAW_PX_PER_MM = 4;

type Pt = [number, number];

/** The index of a colour in a palette, appended when it is new (legacy colorIndex). */
export function colorIndex(palette: RGB[], rgb: RGB): number {
  let i = palette.findIndex((c) => sameRGB(c, rgb));
  if (i < 0) {
    palette.push([...rgb]);
    i = palette.length - 1;
  }
  return i;
}

/** Can the paint tools change this object? Not when it is hidden or locked (#88). */
const editable = (o: DesignObject): boolean => !o.hidden && !(o as { locked?: boolean }).locked;

/** New labels for a picture, keeping the wizard original its old labels came from (#86). */
function replaceLabels(o: BitmapObject, buf: Int32Array): void {
  const next = freezeData(encodeLabels(buf));
  carrySource(o.labels, next);
  o.labels = next;
}

/** The pixel (column, row) of a picture under a hoop-mm point (legacy bmpPixel); may be outside it. */
function pixelAt(o: BitmapObject, x: number, y: number): Pt {
  const [lx, ly] = toLocal(o, x, y);
  const mmH = (o.mmW * o.h) / o.w;
  return [Math.floor((lx / o.mmW + 0.5) * o.w), Math.floor((ly / mmH + 0.5) * o.h)];
}

/** The painted pixel nearest (ix, iy) within 4 px, or null (legacy: a tap just off a shape's edge). */
function nearestPainted(labels: Int32Array, o: BitmapObject, ix: number, iy: number): Pt | null {
  let best: Pt | null = null;
  let bd = Infinity;
  for (let dy = -4; dy <= 4; dy++)
    for (let dx = -4; dx <= 4; dx++) {
      const X = ix + dx;
      const Y = iy + dy;
      if (
        X >= 0 &&
        Y >= 0 &&
        X < o.w &&
        Y < o.h &&
        labels[Y * o.w + X]! >= 0 &&
        dx * dx + dy * dy < bd
      ) {
        bd = dx * dx + dy * dy;
        best = [X, Y];
      }
    }
  return best;
}

/** Flood the region of `start` around pixel `p` with `value`, in place (4-connected scanline-free stack fill). */
function flood(L: Int32Array, w: number, p0: number, start: number, value: number): void {
  const N = L.length;
  const stack = [p0];
  L[p0] = value;
  while (stack.length) {
    const p = stack.pop()!;
    const px = p % w;
    if (px > 0 && L[p - 1] === start) {
      L[p - 1] = value;
      stack.push(p - 1);
    }
    if (px < w - 1 && L[p + 1] === start) {
      L[p + 1] = value;
      stack.push(p + 1);
    }
    if (p >= w && L[p - w] === start) {
      L[p - w] = value;
      stack.push(p - w);
    }
    if (p < N - w && L[p + w] === start) {
      L[p + w] = value;
      stack.push(p + w);
    }
  }
}

// ---------- brush and eraser strokes ----------

/** One picture a stroke paints into: a working copy of its pixels, made when the first one changes. */
interface Target {
  base: BitmapObject;
  palette: RGB[];
  buf: Int32Array | null;
  /**
   * The live picture the board draws while the stroke is on (see `paintPreview`); null until the
   * first dab, false once it could not be made or drawn (the stroke goes on without it).
   */
  live: { ctx: CanvasRenderingContext2D; canvas: HTMLCanvasElement } | null | false;
}

export interface StrokeDeps {
  get: () => EditorState;
  actions: Pick<EditorActions, 'change' | 'mutate' | 'cancelLast' | 'beginDrawing'>;
}

/**
 * A canvas holding the picture as it stands, for the live preview, or false where the browser has
 * no canvas (tests, a canvas refused): the preview is optional and the stroke goes on without it.
 */
function livePicture(o: BitmapObject): Target['live'] {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = o.w;
    canvas.height = o.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(labelCanvas(o), 0, 0);
    return { ctx, canvas };
  } catch {
    return false;
  }
}

/** A new Drawing covering the hoop, empty (legacy: the first brush stroke). */
function newDrawing(hoopId: string): Omit<BitmapObject, 'id'> {
  const hp = hoopById(hoopId);
  const w = Math.round(hp.w * DRAW_PX_PER_MM);
  const h = Math.round(hp.h * DRAW_PX_PER_MM);
  return {
    type: 'bitmap',
    name: strings.paint.drawing,
    w,
    h,
    labels: freezeData([-1, w * h]),
    palette: [],
    mmW: hp.w,
    x: 0,
    y: 0,
    rot: 0,
    flip: false,
  };
}

/**
 * One brush or eraser stroke, pointer-down to pointer-up (R8). It paints into decoded working
 * copies of the pictures' labels and commits new encoded arrays in one history step when the
 * pointer lifts; the stored `labels` are never edited. The first brush stroke of a session adds
 * the Drawing first (R9), which is the step an abort takes back.
 */
export class Stroke {
  private readonly targets = new Map<number, Target>();
  private readonly cands: BitmapObject[] = [];
  private readonly kind: 'brush' | 'erase';
  private readonly rMM: number;
  private readonly value: number;
  private began = false;
  private brushId = -1;
  private last: Pt;

  constructor(
    kind: 'brush' | 'eraser',
    private readonly deps: StrokeDeps,
    private readonly key: string,
    start: Pt,
  ) {
    const s = deps.get();
    this.kind = kind === 'brush' ? 'brush' : 'erase';
    this.rMM = (kind === 'brush' ? s.brush : s.eraser) / 2;
    this.last = start;
    if (kind === 'brush') {
      let o = s.drawId === null ? undefined : s.doc.objects.find((q) => q.id === s.drawId);
      // a hidden or locked Drawing is left alone: the stroke starts a new one
      if (!o || !isBitmap(o) || !editable(o)) {
        this.began = true;
        const id = deps.actions.beginDrawing(key, newDrawing(s.doc.hoop));
        o = deps.get().doc.objects.find((q) => q.id === id);
      }
      const base = o as BitmapObject;
      const palette = [...base.palette];
      this.value = colorIndex(palette, s.color);
      this.brushId = base.id;
      this.targets.set(base.id, { base, palette, buf: null, live: null });
    } else {
      this.value = -1;
      for (const o of s.doc.objects) if (isBitmap(o) && editable(o)) this.cands.push(o);
    }
    this.line(start, start);
  }

  /** Paint from the last point to this one (legacy stampLine). */
  stamp(to: Pt): void {
    this.line(this.last, to);
    this.last = to;
  }

  private line(a: Pt, b: Pt): void {
    const { rMM } = this;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(0.3, rMM / 3)));
    const dirty = new Map<Target, [number, number, number, number]>();
    for (let i = 0; i <= n; i++) {
      const x = a[0] + ((b[0] - a[0]) * i) / n;
      const y = a[1] + ((b[1] - a[1]) * i) / n;
      if (this.kind === 'brush') this.disc(this.targets.get(this.brushId)!, x, y, dirty);
      else
        for (const o of this.cands) {
          let t = this.targets.get(o.id);
          if (!t)
            this.targets.set(o.id, (t = { base: o, palette: o.palette, buf: null, live: null }));
          this.disc(t, x, y, dirty);
        }
    }
    for (const [t, r] of dirty) this.refresh(t, r);
  }

  /** Paint a round dab into one picture (legacy stampDisc). */
  private disc(
    t: Target,
    x: number,
    y: number,
    dirty: Map<Target, [number, number, number, number]>,
  ) {
    const o = t.base;
    const [lx, ly] = toLocal(o, x, y);
    const mmH = (o.mmW * o.h) / o.w;
    const px = (lx / o.mmW + 0.5) * o.w;
    const py = (ly / mmH + 0.5) * o.h;
    const r = (this.rMM / o.mmW) * o.w;
    const x0 = Math.max(0, Math.floor(px - r));
    const x1 = Math.min(o.w - 1, Math.ceil(px + r));
    const y0 = Math.max(0, Math.floor(py - r));
    const y1 = Math.min(o.h - 1, Math.ceil(py + r));
    for (let yy = y0; yy <= y1; yy++)
      for (let xx = x0; xx <= x1; xx++) {
        const dx = xx + 0.5 - px;
        const dy = yy + 0.5 - py;
        if (dx * dx + dy * dy > r * r) continue;
        const j = yy * o.w + xx;
        if ((t.buf ?? decoded(o))[j] === this.value) continue;
        t.buf ??= Int32Array.from(decoded(o));
        t.buf[j] = this.value;
        const d = dirty.get(t);
        if (d) {
          d[0] = Math.min(d[0], xx);
          d[1] = Math.min(d[1], yy);
          d[2] = Math.max(d[2], xx);
          d[3] = Math.max(d[3], yy);
        } else dirty.set(t, [xx, yy, xx, yy]);
      }
  }

  /** Redraw the changed rectangle of a target's live picture, making the picture on first use. */
  private refresh(t: Target, [x0, y0, x1, y1]: [number, number, number, number]): void {
    if (t.live === false) return;
    if (!t.live) {
      t.live = livePicture(t.base);
      if (!t.live) return; // no canvas to preview on: the stroke still commits
      paintPreview.set(t.base.id, t.live.canvas);
    }
    try {
      const buf = t.buf!;
      const w = x1 - x0 + 1;
      const h = y1 - y0 + 1;
      const img = t.live.ctx.createImageData(w, h);
      for (let yy = 0; yy < h; yy++)
        for (let xx = 0; xx < w; xx++) {
          const l = buf[(y0 + yy) * t.base.w + x0 + xx]!;
          const c = l < 0 ? undefined : t.palette[l];
          if (!c) continue;
          const i = 4 * (yy * w + xx);
          img.data[i] = c[0];
          img.data[i + 1] = c[1];
          img.data[i + 2] = c[2];
          img.data[i + 3] = 255;
        }
      t.live.ctx.putImageData(img, x0, y0);
    } catch (e) {
      // Not a missing canvas but a real fault (#88, #110): say so, and stop previewing this picture
      // rather than fail every dab. The stroke still commits.
      console.warn('The brush preview failed; the stroke still commits', e);
      t.live = false;
      paintPreview.delete(t.base.id);
    }
  }

  private dropPreview(): void {
    for (const id of this.targets.keys()) paintPreview.delete(id);
  }

  /** The pointer lifted: commit what was painted as one undo step. */
  commit(): void {
    this.dropPreview();
    const edits = [...this.targets.entries()].filter(([, t]) => t.buf);
    if (!edits.length) {
      this.abort();
      return;
    }
    const apply = (doc: { objects: { id: number }[] }) => {
      for (const [id, t] of edits) {
        const o = doc.objects.find((q) => q.id === id) as BitmapObject | undefined;
        if (!o || o.type !== 'bitmap') continue;
        replaceLabels(o, t.buf!);
        o.palette = t.palette.map((c) => [...c] as RGB);
      }
    };
    if (this.began) this.deps.actions.mutate(apply as never);
    else this.deps.actions.change(null, apply as never);
  }

  /** Throw the stroke away: a pinch took over, or nothing was painted. */
  abort(): void {
    this.dropPreview();
    if (this.began) this.deps.actions.cancelLast(this.key);
    this.began = false;
  }
}

// ---------- the paint bucket ----------

export interface BucketDeps {
  get: () => EditorState;
  actions: Pick<EditorActions, 'change' | 'clearSel' | 'showToast'>;
  measure: TextMeasurer;
}

/** Commit new labels (and palette) for one picture as one undo step. */
function setPixels(deps: BucketDeps, id: number, buf: Int32Array, palette?: RGB[]): void {
  deps.actions.change(null, (doc) => {
    const o = doc.objects.find((q) => q.id === id);
    if (!o || !isBitmap(o)) return;
    replaceLabels(o, buf);
    if (palette) o.palette = palette.map((c) => [...c] as RGB);
  });
}

/** Where a bucket tap starts in a picture: its pixel, or the nearest painted one (null = nowhere). */
function startPixel(o: BitmapObject, x: number, y: number, search: boolean): Pt | null {
  const [ix, iy] = pixelAt(o, x, y);
  if (ix < 0 || iy < 0 || ix >= o.w || iy >= o.h) return null;
  if (!search || decoded(o)[iy * o.w + ix]! >= 0) return [ix, iy];
  return nearestPainted(decoded(o), o, ix, iy);
}

/** A tap of the Paint bucket at a hoop-mm point; `pad` is the hit margin in mm (legacy bucketAt). */
export function bucketAt(deps: BucketDeps, x: number, y: number, pad: number): void {
  const s = deps.get();
  if (s.bucketMode === 'erase') {
    bucketErase(deps, x, y, pad);
    return;
  }
  const h = topHit(s.doc.objects, x, y, deps.measure, pad);
  if (h && !isBitmap(h)) {
    if (h.type === 'stitches') return; // an embroidery file has no single colour to change
    const color = [...s.color] as RGB;
    deps.actions.change(null, (doc) => {
      const q = doc.objects.find((o) => o.id === h.id);
      if (!q) return;
      if (isShape(q) && !q.filled) q.outlineColor = color;
      else (q as { color: RGB }).color = color;
    });
    return;
  }
  // Not on a picture: the Drawing is found by its bounds, not by what is painted on it.
  const o =
    h ??
    [...s.doc.objects]
      .reverse()
      .find(
        (q) =>
          isBitmap(q) &&
          editable(q) &&
          q.name === strings.paint.drawing &&
          hit(q, x, y, deps.measure, pad, true),
      );
  if (!o || !isBitmap(o)) return;
  const p = startPixel(o, x, y, o.name !== strings.paint.drawing);
  if (!p) return;
  const labels = decoded(o);
  const start = labels[p[1] * o.w + p[0]]!;
  const palette = [...o.palette];
  const idx = colorIndex(palette, s.color);
  if (idx === start) return;
  const buf = Int32Array.from(labels);
  flood(buf, o.w, p[1] * o.w + p[0], start, idx);
  setPixels(deps, o.id, buf, palette);
}

/** Erase with the bucket: a picture's whole region, a shape's fill or the shape, or the words (legacy bucketErase). */
function bucketErase(deps: BucketDeps, x: number, y: number, pad: number): void {
  const h = topHit(deps.get().doc.objects, x, y, deps.measure, pad);
  if (!h) return;
  const remove = () => {
    deps.actions.change(null, (doc) => {
      doc.objects = doc.objects.filter((q) => q.id !== h.id);
    });
    deps.actions.clearSel();
  };
  if (h.type === 'text' || h.type === 'stitches') {
    remove();
    deps.actions.showToast(strings.paint.removed);
    return;
  }
  if (isShape(h)) {
    if (h.filled && h.outline)
      deps.actions.change(null, (doc) => {
        const q = doc.objects.find((o) => o.id === h.id);
        if (q && isShape(q)) q.filled = false;
      });
    else remove();
    return;
  }
  if (!isBitmap(h)) return;
  const p = startPixel(h, x, y, true);
  if (!p) return;
  const labels = decoded(h);
  const buf = Int32Array.from(labels);
  flood(buf, h.w, p[1] * h.w + p[0], labels[p[1] * h.w + p[0]]!, -1);
  setPixels(deps, h.id, buf);
}
