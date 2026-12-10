// Ported from legacy/Embroidery-Maker.html stitchPaths, drawStitchObj (the original MVP, GPL-3.0-or-later)
import { STITCH_CODES } from '@em/engine';
import type { RGB, StitchesObject } from '../doc/model';
import type { DrawDeps, PathFactory } from './draw';

const rgbCSS = (c: RGB) => `rgb(${c[0]},${c[1]},${c[2]})`;

/**
 * An embroidery file as SVG path data, one string per thread colour, in mm (`data` is 0.1 mm).
 * A jump, or the first stitch after a trim or colour change, moves; a stitch after a stitch or a
 * jump draws a line; a colour code starts the next string. (Legacy started a new subpath on the
 * stitch after a jump; we draw the travel to the first needle drop.)
 */
export function stitchPathData(o: StitchesObject): string[] {
  const blocks: string[] = [''];
  let prev = false;
  for (let i = 0; i + 2 < o.data.length; i += 3) {
    const x = o.data[i]! / 10;
    const y = o.data[i + 1]! / 10;
    const t = o.data[i + 2]!;
    if (t === STITCH_CODES.color) {
      blocks.push('');
      prev = false;
      continue;
    }
    if (t === STITCH_CODES.trim) {
      prev = false;
      continue;
    }
    const last = blocks.length - 1;
    blocks[last] += (t === STITCH_CODES.jump || !prev ? 'M' : 'L') + `${x} ${y}`;
    prev = true;
  }
  return blocks;
}

// Per data array, then per path factory, so a redraw doesn't rebuild the paths and a test's fake
// paths never leak into the browser's. `data` is never edited in place and every copy of the doc
// shares it (doc/clone), so the cache holds across edits, drags and undo.
const caches = new WeakMap<readonly number[], WeakMap<PathFactory, Path2D[]>>();

function pathsOf(o: StitchesObject, f: PathFactory): Path2D[] {
  let byFactory = caches.get(o.data);
  if (!byFactory) caches.set(o.data, (byFactory = new WeakMap()));
  let paths = byFactory.get(f);
  if (!paths) byFactory.set(f, (paths = stitchPathData(o).map((d) => f(d))));
  return paths;
}

/** Draw the stitches in mm space, centred on the object's origin. */
export function drawStitches(c: CanvasRenderingContext2D, o: StitchesObject, deps: DrawDeps) {
  c.save();
  c.scale(o.scale, o.scale);
  c.lineWidth = 0.45 / o.scale;
  c.lineCap = c.lineJoin = 'round';
  pathsOf(o, deps.path).forEach((p, i) => {
    c.strokeStyle = rgbCSS(o.colors[i] ?? [0, 0, 0]);
    c.stroke(p);
  });
  c.restore();
}
