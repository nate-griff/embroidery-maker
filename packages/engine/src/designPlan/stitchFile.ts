// An imported embroidery file in a design (a `stitches` object) as stitch groups: its own stitches,
// scaled, flipped, rotated and moved, with no lock stitches (ruling R9). Reads `data` the way
// legacy mergeStitchFiles does (legacy/Embroidery-Maker.html, the original MVP, GPL-3.0-or-later): a
// stitch with no stitch or jump before it in its colour is a jump, a trim ends the run, and a
// colour code starts the next of `colors` (black when there are too few).
import { STITCH_CODES, type StitchesObject } from '../design/types';
import type { Pt } from '../geometry/point';
import { applyMatrix } from '../geometry/transform';
import type { RGB } from '../plan/types';
import type { StitchGroup } from '../stitchPlan/types';
import { objectMatrix } from './geometry';
import { threadOf } from './shape';

const BLACK: RGB = [0, 0, 0];

/**
 * One group per run, in file order, each `asIs` (assembled as it is, left alone by the safety
 * cleanup). Each group starts where a jump lands; a jump in mid-run sets `jumpAfter` and a trim
 * sets `trimAfter` on the run it ends. A run of one point sews nothing and is dropped. Hoop mm.
 */
export function stitchesGroups(o: StitchesObject): StitchGroup[] {
  const m = objectMatrix(o);
  const k = o.scale / 10;
  const out: StitchGroup[] = [];
  let block = 0;
  /** The colour index of the last group in `out`. */
  let lastBlock = -1;
  let run: Pt[] = [];

  /** Ends the current run; `how` marks what follows it. */
  const end = (how?: 'trimAfter' | 'jumpAfter'): void => {
    if (run.length > 1) {
      const g: StitchGroup = {
        color: threadOf(o.colors[block] ?? BLACK),
        stitches: run,
        lockStart: null,
        lockEnd: null,
        asIs: true,
      };
      if (how) g[how] = true;
      out.push(g);
      lastBlock = block;
    } else if (how === 'trimAfter' && lastBlock === block) {
      // a trim after a jump that sewed nothing cuts after the run before the jump
      const prev = out[out.length - 1]!;
      delete prev.jumpAfter;
      prev.trimAfter = true;
    }
    run = [];
  };

  for (let i = 0; i + 2 < o.data.length; i += 3) {
    const code = o.data[i + 2];
    if (code === STITCH_CODES.color) {
      end();
      block++;
      continue;
    }
    if (code === STITCH_CODES.trim) {
      end('trimAfter');
      continue;
    }
    const p = applyMatrix(m, { x: o.data[i]! * k, y: o.data[i + 1]! * k });
    if (code === STITCH_CODES.jump) {
      // a jump after stitches ends that run; consecutive jumps just move the landing point
      if (run.length > 1) end('jumpAfter');
      run = [p];
    } else run.push(p);
  }
  end();
  // a jump at the very end goes nowhere: the piece after the file decides how it is reached
  delete out[out.length - 1]?.jumpAfter;
  return out;
}
