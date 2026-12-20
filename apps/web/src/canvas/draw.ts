// Ported from legacy/Embroidery-Maker.html draw, drawMultiSelection, drawSelection, drawObject, drawText, drawShape, libPath, libParts, knockDraw, drawBitmapKnocked (the traced-shape part) (the original MVP, GPL-3.0-or-later)
import {
  hoopById,
  isBitmap,
  isShape,
  isStitches,
  isText,
  type DesignObject,
  type LocalDesignDoc,
  type RGB,
  type ShapeObject,
  type TextObject,
} from '../doc/model';
import { hoopName } from '../doc/model';
import { strings } from '../strings';
import { drawBitmap, knockersAbove, knockable } from './bitmap';
import { aabb, objBox, toWorld, unionBox } from './geometry';
import {
  flattenSubpaths,
  fontFamilyOf,
  SubpathBuilder,
  tracedDropped,
  transformSubpaths,
  type LoadedFont,
  type Matrix,
  type Pt,
} from '@em/engine';
import { fontCSS, inkFont } from './fonts';
import { inkTextShape } from './inkText';
import { drawStitches } from './stitches';
import { codeFillRule, isCodeShape, libMap, SH, shapePath, type PathMap } from './shapes';
import { cachedLayout, type TextMeasurer } from './textLayout';
import { toScreen, type View } from './view';

/** A snap guide: a vertical line at `x` mm and/or a horizontal one at `y` mm (null = none). */
export interface Guide {
  x: number | null;
  y: number | null;
}

export interface Scene {
  doc: LocalDesignDoc;
  sel: number | null;
  multi: number[];
  grid: boolean;
  /** The pen tool's points so far, in mm. */
  pen: [number, number][];
  guides: Guide[];
  /** Where the pointer is, in board px, so the pen preview can run a line to it. */
  cursor?: [number, number] | null;
  /** The Brush or Eraser circle at the pointer: its radius in mm, and the brush colour it is tinted with. */
  paintCursor?: { rMM: number; fill?: RGB } | null;
}

export type { PathMap };

/** Builds a Path2D from path text, optionally mapped. The browser one is made in the Editor. */
export type PathFactory = (d: string, map?: PathMap) => Path2D;

export interface DrawDeps {
  measure: TextMeasurer;
  path: PathFactory;
}

const rgbCSS = (c: RGB) => `rgb(${c[0]},${c[1]},${c[2]})`;
const inch = (mm: number) => (mm / 25.4).toFixed(1);

/** Handle radius in screen px. */
export const handleRadius = (v: View) => (v.coarse ? 19 : 14);

function roundRect(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r0: number,
) {
  const r = Math.min(r0, w / 2, h / 2);
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

// ---------- objects ----------

// Per path factory, so a test's fake paths never leak into the browser's.
const caches = new WeakMap<PathFactory, Map<string, Path2D | Path2D[]>>();
function cacheOf(f: PathFactory) {
  let m = caches.get(f);
  if (!m) caches.set(f, (m = new Map()));
  return m;
}

function libPath(f: PathFactory, kind: string, w: number, h: number): Path2D {
  const cache = cacheOf(f);
  const key = `p|${kind}|${w}|${h}`;
  let p = cache.get(key) as Path2D | undefined;
  if (!p) {
    p = f(SH[kind]!.d, libMap(kind, w, h));
    if (cache.size > 400) cache.clear();
    cache.set(key, p);
  }
  return p;
}

// Pieces of a shape made of overlapping parts, filled one by one so overlaps always join up.
function libParts(f: PathFactory, kind: string, w: number, h: number): Path2D[] {
  const cache = cacheOf(f);
  const key = `parts|${kind}|${w}|${h}`;
  let parts = cache.get(key) as Path2D[] | undefined;
  if (!parts) {
    const m = libMap(kind, w, h);
    parts = SH[kind]!.d.split(/(?=M)/)
      .filter(Boolean)
      .map((d) => f(d, m));
    if (cache.size > 400) cache.clear();
    cache.set(key, parts);
  }
  return parts;
}

/** The engine's shadow offset, × size (SHADOW_DX / SHADOW_DY in designPlan/text, not exported). */
const SHADOW_DX = 0.056;
const SHADOW_DY = 0.08;
/** Running stitches and satin fallbacks are drawn as 0.4 mm lines. */
const LINE_MM = 0.4;

/** "Sews best" letters, drawn from the engine's own shapes. Each area keeps its own fill rule. */
function drawInkText(c: CanvasRenderingContext2D, o: TextObject, font: LoadedFont, knock?: Knock) {
  const { parts } = inkTextShape(o, font);
  const col = (x: RGB) => (knock ? KNOCK_INK : rgbCSS(x));
  const filled = o.filled !== false;
  const trace = (rings: readonly { x: number; y: number }[][]) => {
    c.beginPath();
    for (const ring of rings) {
      ring.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
      c.closePath();
    }
  };
  const lines = (ls: readonly { x: number; y: number }[][]) => {
    c.beginPath();
    for (const l of ls) l.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
  };
  c.lineJoin = 'round';
  c.miterLimit = 2;
  // the stitched outline is a band of outlineW centred on the letter edge (borderRegion): a stroke
  // of outlineW, drawn before the fill so the inner half is covered
  const lw = o.outlineW;
  const areas = parts.filter((p) => p.kind === 'area');
  if (o.shadow) {
    c.save();
    c.translate(SHADOW_DX * o.size, SHADOW_DY * o.size);
    c.fillStyle = c.strokeStyle = col(o.shadowColor || [20, 20, 20]);
    for (const p of areas) {
      trace(p.rings);
      if (o.outline) {
        c.lineWidth = lw;
        c.stroke();
      }
      if (filled) c.fill(p.fillRule);
    }
    c.restore();
  }
  if (o.outline) {
    c.strokeStyle = col(o.outlineColor);
    c.lineWidth = lw;
    for (const p of areas) {
      trace(p.rings);
      c.stroke();
    }
  }
  if (filled) {
    for (const p of parts) {
      if (p.kind === 'area') {
        c.fillStyle = col(p.rgb);
        trace(p.rings);
        c.fill(p.fillRule);
        if (knock) {
          c.strokeStyle = KNOCK_INK;
          c.lineWidth = 2 * knock.grow;
          c.stroke();
        }
      } else {
        c.strokeStyle = col(p.rgb);
        c.lineWidth = LINE_MM;
        lines(p.lines);
        c.stroke();
      }
    }
  }
}

/** Draw the words solid black, grown by `grow` mm: the shape that clears the picture behind them. */
interface Knock {
  grow: number;
}
const KNOCK_INK = '#000';

function drawText(c: CanvasRenderingContext2D, o: TextObject, m: TextMeasurer, knock?: Knock) {
  const ink = fontFamilyOf(o.font) === 'inkstitch' ? inkFont(o.font) : undefined;
  if (ink !== undefined) {
    drawInkText(c, o, ink, knock);
    return;
  }
  const L = cachedLayout(o, m);
  const k = o.size / 100;
  c.save();
  c.translate(L.dx, L.dy);
  c.scale(k, k);
  c.font = fontCSS(o.font);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.miterLimit = 2;
  const items = L.straight ? [{ ch: o.text || '', x: 0, y: 0, a: 0, oy: 0 }] : L.chars;
  const paint = (fn: (ch: string) => void) => {
    for (const it of items) {
      c.save();
      c.translate(it.x, it.y);
      c.rotate(it.a);
      c.translate(0, it.oy || 0);
      fn(it.ch);
      c.restore();
    }
  };
  const filled = o.filled !== false;
  // Outline is drawn twice as wide under filled letters (half is covered), or centered on hollow letters.
  const lw = ((filled ? 2 : 1) * o.outlineW) / k;
  if (o.shadow) {
    const off = 8; // shadow offset, in font units (8% of the letter size)
    c.save();
    c.translate(off * 0.7, off);
    c.fillStyle = c.strokeStyle = knock ? KNOCK_INK : rgbCSS(o.shadowColor || [20, 20, 20]);
    if (o.outline) {
      c.lineWidth = lw;
      paint((ch) => c.strokeText(ch, 0, 0));
    }
    if (filled) paint((ch) => c.fillText(ch, 0, 0));
    c.restore();
  }
  if (o.outline) {
    c.strokeStyle = knock ? KNOCK_INK : rgbCSS(o.outlineColor);
    c.lineWidth = lw;
    paint((ch) => c.strokeText(ch, 0, 0));
  }
  if (filled) {
    c.fillStyle = knock ? KNOCK_INK : rgbCSS(o.color);
    paint((ch) => c.fillText(ch, 0, 0));
    if (knock) {
      // a touch thicker, so thin script strokes clear too (legacy `grow`)
      c.strokeStyle = KNOCK_INK;
      c.lineWidth = (2 * knock.grow) / k;
      paint((ch) => c.strokeText(ch, 0, 0));
    }
  }
  c.restore();
}

function drawShape(c: CanvasRenderingContext2D, o: ShapeObject, deps: DrawDeps) {
  const lib = SH[o.kind];
  if (lib) {
    const p = libPath(deps.path, o.kind, o.w, o.h);
    if (o.filled) {
      c.fillStyle = rgbCSS(o.color);
      if (lib.rule === 'nonzero')
        for (const part of libParts(deps.path, o.kind, o.w, o.h)) c.fill(part);
      else c.fill(p, lib.rule);
    }
    if (o.outline) {
      c.strokeStyle = rgbCSS(o.outlineColor);
      c.lineWidth = o.outlineW;
      c.lineJoin = 'round';
      c.stroke(p);
    }
    return;
  }
  if (!isCodeShape(o.kind)) return;
  c.beginPath();
  shapePath(o, c);
  if (o.filled) {
    c.fillStyle = rgbCSS(o.color);
    const rule = codeFillRule(o);
    if (rule === 'evenodd') c.fill(rule);
    else c.fill();
  }
  if (o.outline) {
    c.strokeStyle = rgbCSS(o.outlineColor);
    c.lineWidth = o.outlineW;
    c.lineJoin = 'round';
    c.stroke();
  }
}

/**
 * What a word clears, drawn in hoop mm space (legacy knockDraw): `letters` the words solid black and
 * grown 0.7 mm, `box` the words' box padded by max(0.8, 0.12 × its height). Leaves the transform
 * and the style as it found them.
 */
export function drawKnocker(c: CanvasRenderingContext2D, t: TextObject, deps: DrawDeps) {
  c.save();
  c.translate(t.x, t.y);
  c.rotate((t.rot * Math.PI) / 180);
  if (t.flip) c.scale(-1, 1);
  c.fillStyle = c.strokeStyle = KNOCK_INK;
  if (t.clearUnder === 'letters') drawText(c, t, deps.measure, { grow: 0.7 });
  else {
    const b = objBox(t, deps.measure);
    const pad = Math.max(0.8, b.h * 0.12);
    c.fillRect(
      (b.cx || 0) - b.w / 2 - pad,
      (b.cy || 0) - b.h / 2 - pad,
      b.w + 2 * pad,
      b.h + 2 * pad,
    );
  }
  c.restore();
}

/**
 * A traced shape's rings in hoop mm, as the planner sews them: its outline (smooth shapes as their
 * curves, not their raw points, #89) placed by the shape and flattened to 0.05 mm, as the planner's
 * `shapeRings` (less the GEOS clean-up). A traced shape with no points of its own is its w x h box.
 */
export function tracedRings(o: ShapeObject): Pt[][] {
  const src: ShapeObject =
    o.rings || o.pts
      ? o
      : {
          ...o,
          pts: [
            [-0.5, -0.5],
            [0.5, -0.5],
            [0.5, 0.5],
            [-0.5, 0.5],
          ],
        };
  const sink = new SubpathBuilder();
  shapePath(src, sink);
  const a = (o.rot * Math.PI) / 180;
  const f = o.flip ? -1 : 1;
  const m: Matrix = [Math.cos(a) * f, Math.sin(a) * f, -Math.sin(a), Math.cos(a), o.x, o.y];
  return flattenSubpaths(transformSubpaths(sink.result(), m), TRACED_FLATTEN_MM).filter(
    (r) => r.length >= 3,
  );
}

/** The planner's flattening tolerance for shapes (designPlan/geometry.ts FLATTEN_MM). */
const TRACED_FLATTEN_MM = 0.05;

/**
 * Does a traced shape sit mostly under a word's padded box and isn't much bigger (legacy knockMask)?
 * Judged on true areas, as the planner does (`tracedDropped`): the shape's own rings in hoop mm
 * against the word's padded box, not their bounding boxes.
 */
export function tracedGone(o: ShapeObject, knockers: readonly TextObject[], deps: DrawDeps) {
  let rings: Pt[][] | undefined;
  return knockers.some((t) => {
    if (t.clearUnder !== 'box') return false;
    rings ??= tracedRings(o);
    if (rings.length === 0) return false;
    const b = objBox(t, deps.measure);
    const pad = Math.max(0.8, b.h * 0.12);
    const cx = b.cx || 0;
    const cy = b.cy || 0;
    const box = (
      [
        [cx - b.w / 2 - pad, cy - b.h / 2 - pad],
        [cx + b.w / 2 + pad, cy - b.h / 2 - pad],
        [cx + b.w / 2 + pad, cy + b.h / 2 + pad],
        [cx - b.w / 2 - pad, cy + b.h / 2 + pad],
      ] as const
    ).map(([lx, ly]): Pt => {
      const [x, y] = toWorld(t, t.flip ? -lx : lx, ly);
      return { x, y };
    });
    return tracedDropped(rings, box, (b.w + 2 * pad) * (b.h + 2 * pad));
  });
}

let scratch: HTMLCanvasElement | null = null;

/** Draw one object in mm space (the caller has set the mm transform). `knockers` are the words above it that clear it. */
export function drawObject(
  c: CanvasRenderingContext2D,
  o: DesignObject,
  deps: DrawDeps,
  knockers: readonly TextObject[] = [],
) {
  if (!isText(o) && !isShape(o) && !isStitches(o) && !isBitmap(o)) return;
  c.save();
  c.translate(o.x, o.y);
  c.rotate((o.rot * Math.PI) / 180);
  if (o.flip) c.scale(-1, 1);
  if (isBitmap(o)) drawBitmap(c, o, deps, knockers);
  else if (isText(o)) drawText(c, o, deps.measure);
  else if (isStitches(o)) drawStitches(c, o, deps);
  else drawShape(c, o, deps);
  c.restore();
}

/**
 * A traced shape under words that clear it: gone when it sits mostly under a `box`, else drawn with
 * every knocker's box or letters cut out of it (legacy drawBitmapKnocked and the traced-shape part of knockMask).
 */
export function drawKnockedShape(
  c: CanvasRenderingContext2D,
  o: ShapeObject,
  deps: DrawDeps,
  knockers: readonly TextObject[],
) {
  if (tracedGone(o, knockers, deps)) return;
  const cv = c.canvas as HTMLCanvasElement | undefined;
  if (!cv || typeof c.getTransform !== 'function') {
    drawObject(c, o, deps);
    return;
  }
  const m = c.getTransform();
  const r = deviceRect(aabb(o, deps.measure), m, cv.width, cv.height);
  if (!r) return; // wholly off the board
  scratch ??= document.createElement('canvas');
  if (scratch.width !== cv.width || scratch.height !== cv.height) {
    scratch.width = cv.width;
    scratch.height = cv.height;
  }
  const k = scratch.getContext('2d');
  if (!k) {
    drawObject(c, o, deps);
    return;
  }
  // Only the shape's own box is cleared, drawn, cut and copied: a traced picture has many shapes,
  // and doing the whole board for each one every frame made dragging slow (#89).
  const [rx, ry, rw, rh] = r;
  k.save();
  k.setTransform(1, 0, 0, 1, 0, 0);
  k.clearRect(rx, ry, rw, rh);
  k.beginPath();
  k.rect(rx, ry, rw, rh);
  k.clip();
  k.setTransform(m);
  drawObject(k, o, deps);
  k.globalCompositeOperation = 'destination-out';
  for (const t of knockers) drawKnocker(k, t, deps);
  k.restore();
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(scratch, rx, ry, rw, rh, rx, ry, rw, rh);
  c.restore();
}

/** Device pixels padding a shape's box, for anti-aliasing and the outline's round joins. */
const KNOCK_PAD_PX = 4;

/**
 * A hoop-mm box mapped through `m` to whole device pixels, padded and clipped to the canvas:
 * `[x, y, w, h]`, or null when nothing of it is on the canvas.
 */
export function deviceRect(
  [x0, y0, x1, y1]: readonly [number, number, number, number],
  m: Pick<DOMMatrix, 'a' | 'b' | 'c' | 'd' | 'e' | 'f'>,
  cw: number,
  ch: number,
): [number, number, number, number] | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ] as const) {
    xs.push(m.a * x + m.c * y + m.e);
    ys.push(m.b * x + m.d * y + m.f);
  }
  const L = Math.max(0, Math.floor(Math.min(...xs)) - KNOCK_PAD_PX);
  const T = Math.max(0, Math.floor(Math.min(...ys)) - KNOCK_PAD_PX);
  const R = Math.min(cw, Math.ceil(Math.max(...xs)) + KNOCK_PAD_PX);
  const B = Math.min(ch, Math.ceil(Math.max(...ys)) + KNOCK_PAD_PX);
  return R > L && B > T ? [L, T, R - L, B - T] : null;
}

// ---------- selection ----------

const SEL_MARGIN = 5; // screen px between the object and its selection box

/** Corner points of the selection box in screen px, and the half sizes in mm. */
function selBox(v: View, o: DesignObject, m: TextMeasurer) {
  const b = objBox(o, m);
  const mg = SEL_MARGIN / v.s;
  const hw = b.w / 2 + mg;
  const hh = b.h / 2 + mg;
  const bx = b.cx || 0;
  const by = b.cy || 0;
  const pts = (
    [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ] as const
  ).map(([x, y]) => toScreen(v, ...toWorld(o, x + bx, y + by)));
  return { pts, hh, bx, by };
}

/** Where the scale and rotate handles of a single selected object sit, in board px. */
export function handlePoints(
  v: View,
  o: DesignObject,
  m: TextMeasurer,
): { scale: [number, number]; rotate: [number, number] } {
  const { pts, hh, bx, by } = selBox(v, o, m);
  return {
    scale: pts[2]!,
    rotate: toScreen(v, ...toWorld(o, bx, by - hh - (handleRadius(v) * 2.4) / v.s)),
  };
}

/** The scale handle of a multi-selection, in board px. */
export function multiHandlePoint(v: View, list: DesignObject[], m: TextMeasurer): [number, number] {
  const G = unionBox(list, m);
  const b = toScreen(v, G[2], G[3]);
  return [b[0] + SEL_MARGIN, b[1] + SEL_MARGIN];
}

function scaleIcon(c: CanvasRenderingContext2D, r: number) {
  c.beginPath();
  c.moveTo(-r, -r);
  c.lineTo(r, r);
  c.moveTo(r, r - r * 0.9);
  c.lineTo(r, r);
  c.lineTo(r - r * 0.9, r);
  c.moveTo(-r, -r + r * 0.9);
  c.lineTo(-r, -r);
  c.lineTo(-r + r * 0.9, -r);
  c.stroke();
}

function handle(
  c: CanvasRenderingContext2D,
  hr: number,
  p: [number, number],
  icon: 'scale' | 'rotate',
) {
  c.beginPath();
  c.arc(p[0], p[1], hr, 0, Math.PI * 2);
  c.fillStyle = '#fff';
  c.fill();
  c.lineWidth = 2.5;
  c.strokeStyle = '#b5476b';
  c.stroke();
  c.save();
  c.translate(p[0], p[1]);
  c.strokeStyle = '#8f3354';
  c.lineWidth = 2;
  c.lineCap = 'round';
  const r = hr * 0.45;
  if (icon === 'scale') scaleIcon(c, r);
  else {
    c.beginPath();
    c.arc(0, 0, r, -Math.PI * 0.9, Math.PI * 0.6);
    c.stroke();
    c.beginPath();
    const ex = r * Math.cos(Math.PI * 0.6);
    const ey = r * Math.sin(Math.PI * 0.6);
    c.moveTo(ex - 4, ey - 1);
    c.lineTo(ex, ey);
    c.lineTo(ex + 1, ey - 5);
    c.stroke();
  }
  c.restore();
}

function drawSelection(c: CanvasRenderingContext2D, v: View, o: DesignObject, m: TextMeasurer) {
  if ((o as { locked?: boolean }).locked) {
    const b = aabb(o, m);
    const p0 = toScreen(v, b[0], b[1]);
    const p1 = toScreen(v, b[2], b[3]);
    c.strokeStyle = '#9d8f84';
    c.lineWidth = 2;
    c.setLineDash([4, 4]);
    c.strokeRect(p0[0] - 4, p0[1] - 4, p1[0] - p0[0] + 8, p1[1] - p0[1] + 8);
    c.setLineDash([]);
    return;
  }
  const { pts, hh, bx, by } = selBox(v, o, m);
  const hr = handleRadius(v);
  c.strokeStyle = '#b5476b';
  c.lineWidth = 2;
  c.setLineDash([7, 5]);
  c.beginPath();
  pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
  c.closePath();
  c.stroke();
  c.setLineDash([]);
  const top = toScreen(v, ...toWorld(o, bx, by - hh));
  const hp = handlePoints(v, o, m);
  c.beginPath();
  c.moveTo(top[0], top[1]);
  c.lineTo(hp.rotate[0], hp.rotate[1]);
  c.stroke();
  handle(c, hr, hp.scale, 'scale');
  handle(c, hr, hp.rotate, 'rotate');
}

function drawMultiSelection(
  c: CanvasRenderingContext2D,
  v: View,
  list: DesignObject[],
  m: TextMeasurer,
) {
  if (!list.length) return;
  c.strokeStyle = 'rgba(181,71,107,.5)';
  c.lineWidth = 1;
  c.setLineDash([4, 4]);
  for (const o of list) {
    const b = aabb(o, m);
    const p0 = toScreen(v, b[0], b[1]);
    const p1 = toScreen(v, b[2], b[3]);
    c.strokeRect(p0[0], p0[1], p1[0] - p0[0], p1[1] - p0[1]);
  }
  const G = unionBox(list, m);
  const a = toScreen(v, G[0], G[1]);
  const b = toScreen(v, G[2], G[3]);
  const mg = SEL_MARGIN;
  c.strokeStyle = '#b5476b';
  c.lineWidth = 2;
  c.setLineDash([7, 5]);
  c.strokeRect(a[0] - mg, a[1] - mg, b[0] - a[0] + 2 * mg, b[1] - a[1] + 2 * mg);
  c.setLineDash([]);
  handle(c, handleRadius(v), multiHandlePoint(v, list, m), 'scale');
}

// ---------- the board ----------

/**
 * Draw the whole board. The caller sets the base transform (device pixel ratio) first; this draws in
 * CSS px, switching to mm space for the objects, and leaves the transform as it found it.
 */
export function drawScene(
  c: CanvasRenderingContext2D,
  v: View,
  scene: Scene,
  deps: DrawDeps,
): void {
  const { s, ox, oy, w, h } = v;
  const { doc } = scene;
  const hp = hoopById(doc.hoop);
  const hr = handleRadius(v);
  c.save();
  c.fillStyle = '#e8e1d8';
  c.fillRect(0, 0, w, h);
  const hx = ox - (hp.w / 2) * s;
  const hy = oy - (hp.h / 2) * s;
  const hw = hp.w * s;
  const hh = hp.h * s;
  c.save();
  c.shadowColor = 'rgba(60,40,20,.18)';
  c.shadowBlur = 18;
  c.fillStyle = '#fffdf9';
  c.beginPath();
  roundRect(c, hx, hy, hw, hh, 12);
  c.fill();
  c.restore();
  c.strokeStyle = '#efe6da';
  c.lineWidth = 1;
  c.setLineDash([6, 6]);
  c.beginPath();
  c.moveTo(ox, hy + 8);
  c.lineTo(ox, hy + hh - 8);
  c.moveTo(hx + 8, oy);
  c.lineTo(hx + hw - 8, oy);
  c.stroke();
  c.setLineDash([]);
  if (scene.grid) {
    // Half-inch grid from the hoop center; inch lines darker.
    c.save();
    c.beginPath();
    roundRect(c, hx, hy, hw, hh, 12);
    c.clip();
    const nx = Math.ceil(hp.w / 25.4) * 2;
    for (let k = -nx; k <= nx; k++) {
      const X = ox + k * 12.7 * s;
      c.strokeStyle = k % 2 ? '#f1e9df' : '#e4d6c6';
      c.beginPath();
      c.moveTo(X, hy);
      c.lineTo(X, hy + hh);
      c.stroke();
    }
    const ny = Math.ceil(hp.h / 25.4) * 2;
    for (let k = -ny; k <= ny; k++) {
      const Y = oy + k * 12.7 * s;
      c.strokeStyle = k % 2 ? '#f1e9df' : '#e4d6c6';
      c.beginPath();
      c.moveTo(hx, Y);
      c.lineTo(hx + hw, Y);
      c.stroke();
    }
    c.restore();
  }

  c.save();
  c.translate(ox, oy);
  c.scale(s, s);
  doc.objects.forEach((o, i) => {
    if (o.hidden) return;
    const ks = knockable(o) ? knockersAbove(doc.objects, i, deps.measure) : [];
    if (isShape(o) && ks.length) drawKnockedShape(c, o, deps, ks);
    else drawObject(c, o, deps, ks);
  });
  c.restore();

  // Everything outside the hoop is dimmed, then the hoop edge and its label.
  c.beginPath();
  c.rect(0, 0, w, h);
  roundRect(c, hx, hy, hw, hh, 12);
  c.fillStyle = 'rgba(232,225,216,.82)';
  c.fill('evenodd');
  c.strokeStyle = '#bfae9c';
  c.lineWidth = 2;
  c.setLineDash([8, 6]);
  c.beginPath();
  roundRect(c, hx, hy, hw, hh, 12);
  c.stroke();
  c.setLineDash([]);
  c.fillStyle = '#7b6f66';
  c.font = '15px system-ui, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'top';
  c.fillText(strings.canvas.hoopLabel(hoopName(hp.id), inch(hp.w), inch(hp.h)), ox, hy + hh + 7);
  if (scene.grid) {
    // Inch rulers along the top and left of the hoop.
    c.fillStyle = '#7b6f66';
    c.strokeStyle = '#9d8f84';
    c.lineWidth = 1;
    c.font = '12px system-ui, sans-serif';
    for (let k = 0; k * 6.35 <= hp.w + 0.01; k++) {
      const X = hx + k * 6.35 * s;
      const L = k % 4 === 0 ? 10 : k % 2 === 0 ? 7 : 4;
      c.beginPath();
      c.moveTo(X, hy - 2);
      c.lineTo(X, hy - 2 - L);
      c.stroke();
      if (k % 4 === 0 && k) {
        c.textAlign = 'center';
        c.textBaseline = 'bottom';
        c.fillText(`${k / 4}${strings.canvas.inchMark}`, X, hy - 13);
      }
    }
    for (let k = 0; k * 6.35 <= hp.h + 0.01; k++) {
      const Y = hy + k * 6.35 * s;
      const L = k % 4 === 0 ? 10 : k % 2 === 0 ? 7 : 4;
      c.beginPath();
      c.moveTo(hx - 2, Y);
      c.lineTo(hx - 2 - L, Y);
      c.stroke();
      if (k % 4 === 0 && k) {
        c.textAlign = 'right';
        c.textBaseline = 'middle';
        c.fillText(`${k / 4}${strings.canvas.inchMark}`, hx - 14, Y);
      }
    }
  }
  for (const g of scene.guides) {
    c.strokeStyle = '#e0457b';
    c.lineWidth = 1.5;
    c.setLineDash([5, 4]);
    c.beginPath();
    if (g.x !== null) {
      const X = ox + g.x * s;
      c.moveTo(X, 0);
      c.lineTo(X, h);
    }
    if (g.y !== null) {
      const Y = oy + g.y * s;
      c.moveTo(0, Y);
      c.lineTo(w, Y);
    }
    c.stroke();
    c.setLineDash([]);
  }
  if (scene.pen.length) {
    const pts = scene.pen.map((q) => toScreen(v, q[0], q[1]));
    c.strokeStyle = '#b5476b';
    c.lineWidth = 2.5;
    c.beginPath();
    pts.forEach((q, i) => (i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])));
    if (scene.cursor) c.lineTo(scene.cursor[0], scene.cursor[1]);
    c.stroke();
    pts.forEach((q, i) => {
      c.beginPath();
      c.arc(q[0], q[1], i ? 6 : hr * 0.8, 0, Math.PI * 2);
      c.fillStyle = i ? '#fff' : '#fbeef2';
      c.fill();
      c.strokeStyle = '#b5476b';
      c.lineWidth = 2.5;
      c.stroke();
    });
  }
  if (!doc.objects.length) {
    c.fillStyle = '#a3958a';
    c.font = '600 18px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(strings.canvas.empty1, ox, oy - 14);
    c.fillText(strings.canvas.empty2, ox, oy + 14);
  }
  const o = scene.sel === null ? undefined : doc.objects.find((q) => q.id === scene.sel);
  if (o && !o.hidden) drawSelection(c, v, o, deps.measure);
  else if (scene.multi.length) {
    const ids = new Set(scene.multi);
    drawMultiSelection(
      c,
      v,
      doc.objects.filter((q) => ids.has(q.id) && !q.hidden),
      deps.measure,
    );
  }
  c.restore();
  if (scene.cursor && scene.paintCursor) {
    // Legacy L2581: a white and a dark ring, the brush's circle tinted with its colour.
    const { rMM, fill } = scene.paintCursor;
    c.save();
    c.beginPath();
    c.arc(scene.cursor[0], scene.cursor[1], Math.max(2, rMM * s), 0, Math.PI * 2);
    c.strokeStyle = '#fff';
    c.lineWidth = 3;
    c.stroke();
    c.strokeStyle = '#333';
    c.lineWidth = 1.5;
    c.stroke();
    if (fill) {
      c.fillStyle = rgbCSS(fill);
      c.globalAlpha = 0.35;
      c.fill();
    }
    c.restore();
  }
}
