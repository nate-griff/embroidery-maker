// A small two-colour stitch file for the specs that open an embroidery file, written by the engine's own
// writers so legacy and the rebuilt app can both read it. Imported by relative path: e2e specs run in Node
// and must not pull in the engine's index.
import { writeDST, writePES, type FormatId } from '../../../packages/engine/src/formats/index';
import { PNG } from 'pngjs';
import type { StitchPlan, StitchRecord } from '../../../packages/engine/src/plan/types';

/** A zigzag square, `size` mm a side and centred on the origin: rows 1 mm apart, a stitch every 3 mm. */
function zigzagSquare(size: number): StitchRecord[] {
  const half = (size * 10) / 2; // 0.1 mm
  const rows = size; // one row per mm
  const steps = Math.ceil(size / 3);
  const out: StitchRecord[] = [{ x: -half, y: -half, cmd: 'jump' }];
  for (let r = 0; r <= rows; r++) {
    const y = -half + r * 10;
    const ltr = r % 2 === 0;
    for (let s = 0; s <= steps; s++) {
      const f = s / steps;
      out.push({ x: Math.round(-half + (ltr ? f : 1 - f) * half * 2), y, cmd: 'stitch' });
    }
  }
  return out;
}

/** The fixture plan: a 30 mm red square, then a 20 mm blue one (about 450 stitches). */
function fixturePlan(): StitchPlan {
  return {
    name: 'rose',
    threads: [
      { rgb: [200, 30, 40], name: 'Red' },
      { rgb: [30, 60, 200], name: 'Blue' },
    ],
    records: [
      ...zigzagSquare(30),
      { x: 0, y: 0, cmd: 'color' },
      ...zigzagSquare(20),
      { x: 0, y: 0, cmd: 'end' },
    ],
  };
}

export function fixtureBytes(fmt: Extract<FormatId, 'pes' | 'dst'>): Uint8Array {
  const plan = fixturePlan();
  return fmt === 'pes' ? writePES(plan) : writeDST(plan);
}

/** A 200 x 200 PNG for the picture wizard: white, a red disc (r 60) in the middle and a blue 40 x 40 square in the top-left corner. */
export function fixturePng(): Buffer {
  const png = new PNG({ width: 200, height: 200 });
  for (let y = 0; y < 200; y++) {
    for (let x = 0; x < 200; x++) {
      const i = (y * 200 + x) * 4;
      let rgb = [255, 255, 255];
      if (x >= 10 && x < 50 && y >= 10 && y < 50) rgb = [30, 60, 200];
      else if ((x - 100) ** 2 + (y - 100) ** 2 <= 60 * 60) rgb = [200, 30, 40];
      png.data[i] = rgb[0]!;
      png.data[i + 1] = rgb[1]!;
      png.data[i + 2] = rgb[2]!;
      png.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}
