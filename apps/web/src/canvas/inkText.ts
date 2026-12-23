// "Sews best" text on the canvas: the letters are the engine's own shapes (original code).
// Imports only the GEOS-free Task 1 hooks, so the main chunk stays light (R4).
import {
  elementsPreview,
  inkstitchTextLetters,
  type LoadedFont,
  type PreviewPart,
} from '@em/engine';
import type { TextObject } from '../doc/model';
import { ContentCache } from './contentCache';

export interface InkTextShape {
  w: number;
  h: number;
  /** Centre of the letters' box in the text's local frame. */
  cx: number;
  cy: number;
  parts: PreviewPart[];
}

// Keyed by the fields the letters depend on, per font, not by the object: the store clones every
// object on each edit and pointermove, so an identity key would rebuild every word each time (#26).
const cache = new ContentCache<LoadedFont, InkTextShape>();

// #72: during a live scale every pointermove is a new size, and building the letters takes a few
// ms a word (more on a phone), so meanwhile a word is drawn from the last shape built for it,
// scaled; letters don't scale exactly with size, so the real shape is built when the gesture ends.
let live = false;
/** The last exact shape of each word, by everything but its size. */
const lastExact = new ContentCache<LoadedFont, { size: number; shape: InkTextShape }>(64);
/** The scaled stand-ins of a live scale, so a frame at an unchanged size scales nothing. */
const scaledCache = new ContentCache<LoadedFont, InkTextShape>(16);

/**
 * Whether a gesture (a drag, scale, rotate or pinch) is in progress: while it is, a word whose size
 * changed is drawn from its last real shape, scaled (#72). The board sets it from the store's busy.
 */
export function setLiveGesture(on: boolean): void {
  live = on;
}

/** The letters of `o` as drawable parts with their box, remembered by the fields that shape them. */
export function inkTextShape(o: TextObject, font: LoadedFont): InkTextShape {
  // the parts carry their threads: the text colour, and (#68) the font's own colours
  const rest = JSON.stringify([
    o.text,
    o.arch,
    o.radius || 0,
    o.spacing || 0,
    o.color,
    o.fontColors !== false,
  ]);
  const key = `${o.size}|${rest}`;
  // an arch with a radius keeps its circle at any size, so it doesn't scale: always built
  if (live && !o.radius && cache.peek(font, key) === undefined) {
    const base = lastExact.peek(font, rest);
    if (base !== undefined && base.size > 0)
      return scaledCache.get(font, key, () => scaleShape(base.shape, o.size / base.size));
  }
  const shape = cache.get(font, key, () => buildShape(o, font));
  // the shape a live scale of this word starts from
  lastExact.set(font, rest, { size: o.size, shape });
  return shape;
}

/** `s` scaled by `k` about the text's own origin, which is where the letters scale from. */
function scaleShape(s: InkTextShape, k: number): InkTextShape {
  const pt = (q: { x: number; y: number }) => ({ x: q.x * k, y: q.y * k });
  return {
    w: s.w * k,
    h: s.h * k,
    cx: s.cx * k,
    cy: s.cy * k,
    parts: s.parts.map((p) =>
      p.kind === 'area'
        ? { ...p, rings: p.rings.map((r) => r.map(pt)) }
        : { ...p, lines: p.lines.map((l) => l.map(pt)) },
    ),
  };
}

function buildShape(o: TextObject, font: LoadedFont): InkTextShape {
  const parts = elementsPreview(inkstitchTextLetters(font, o).elements);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of parts)
    for (const ring of p.kind === 'area' ? p.rings : p.lines)
      for (const q of ring) {
        if (q.x < x0) x0 = q.x;
        if (q.x > x1) x1 = q.x;
        if (q.y < y0) y0 = q.y;
        if (q.y > y1) y1 = q.y;
      }
  return x0 > x1
    ? { w: 0, h: 0, cx: 0, cy: 0, parts }
    : { w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, parts };
}
