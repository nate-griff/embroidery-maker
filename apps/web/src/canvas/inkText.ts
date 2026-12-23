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

/** The letters of `o` as drawable parts with their box, remembered by the fields that shape them. */
export function inkTextShape(o: TextObject, font: LoadedFont): InkTextShape {
  // the parts carry their threads: the text colour, and (#68) the font's own colours
  const key = JSON.stringify([
    o.text,
    o.size,
    o.arch,
    o.radius || 0,
    o.spacing || 0,
    o.color,
    o.fontColors !== false,
  ]);
  return cache.get(font, key, () => buildShape(o, font));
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
