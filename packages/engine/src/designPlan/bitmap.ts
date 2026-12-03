// Plans one picture object into engine elements: Task 3's traced colour regions (light to dark,
// 9 R5), each stitched by algorithm 7 in the object's own choice. Original code.
import type { BitmapObject } from '../design/types';
import type { EngineElement } from '../elements/sequence';
import type { Pt } from '../geometry/point';
import { applyMatrix } from '../geometry/transform';
import type { OutlineMode } from '../outline/pieceRails';
import { traceBitmap } from '../picture/trace';
import { objectMatrix } from './geometry';
import { heldRegion, run } from './shape';
import type { ObjectContext, PlannedObject } from './types';

/**
 * Plans `o` in hoop mm. A region's rings go through `objectMatrix(o)` (flip, turn, move), then
 * `stitch` picks the way: auto, missing and appliqué stitch by algorithm 7 `auto` (a picture has no
 * appliqué stops), satin and fill force that mode, outline is a running line round each ring.
 * `labels` overrides the decoded labels (knockout). A picture with no ink plans nothing, silently.
 */
export function planBitmap(
  o: BitmapObject,
  ctx: ObjectContext,
  labels?: Int32Array,
): PlannedObject {
  const m = objectMatrix(o);
  const choice = o.stitch ?? 'auto';
  const mode: OutlineMode = choice === 'satin' ? 'satin' : choice === 'fill' ? 'fill' : 'auto';
  const elements: EngineElement[] = [];
  for (const r of traceBitmap(o, labels)) {
    const rings: Pt[][] = r.rings.map((ring) => ring.map((p) => applyMatrix(m, p)));
    if (choice === 'outline') elements.push(...run(rings, r.color, false));
    else elements.push(...heldRegion(rings, mode, r.color, o, ctx));
  }
  return { objectId: o.id, elements, stops: [], warnings: [] };
}
