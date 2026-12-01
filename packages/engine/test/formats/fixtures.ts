import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command, RGB, StitchPlan, StitchRecord, Thread } from '../../src/index';

export type FixtureName =
  | 'square'
  | 'two-color-trim'
  | 'long-jump'
  | 'negative-offcenter'
  | 'same-color-twice'
  | 'many-colors'
  | 'empty'
  | 'single-stitch'
  | 'edge-commands'
  | 'jump-only'
  | 'legacy-sample';

export const FIXTURE_NAMES: FixtureName[] = [
  'square',
  'two-color-trim',
  'long-jump',
  'negative-offcenter',
  'same-color-twice',
  'many-colors',
  'empty',
  'single-stitch',
  'edge-commands',
  'jump-only',
  'legacy-sample',
];

/** Fixtures with no stitch at all: nothing is sewn, so there are no color blocks or threads. */
export const UNSEWN: readonly FixtureName[] = ['empty', 'jump-only'];

const rec = (cmd: Command, x: number, y: number): StitchRecord => ({ x, y, cmd });
const thread = (rgb: RGB, name: string): Thread => ({ rgb, name });

/** Closed square outline (20 mm = 200 units) in 2 mm (20 unit) stitches starting at (x0, y0). */
function squareStitches(x0: number, y0: number, size = 200, step = 20): StitchRecord[] {
  const pts: StitchRecord[] = [];
  const corners: [number, number][] = [
    [x0 + size, y0],
    [x0 + size, y0 + size],
    [x0, y0 + size],
    [x0, y0],
  ];
  pts.push(rec('stitch', x0, y0));
  let cx = x0;
  let cy = y0;
  for (const [tx, ty] of corners) {
    const n = Math.max(Math.abs(tx - cx), Math.abs(ty - cy)) / step;
    for (let i = 1; i <= n; i++) {
      pts.push(rec('stitch', cx + ((tx - cx) * i) / n, cy + ((ty - cy) * i) / n));
    }
    cx = tx;
    cy = ty;
  }
  return pts;
}

const last = (rs: StitchRecord[]): StitchRecord => rs[rs.length - 1]!;
const at = (cmd: Command, rs: StitchRecord[]): StitchRecord => rec(cmd, last(rs).x, last(rs).y);

function legacySample(): StitchPlan {
  const file = resolve(
    fileURLToPath(import.meta.url),
    '../../../../../docs/review/2026-11-30/app_plan.json',
  );
  const legacy = JSON.parse(readFileSync(file, 'utf8')) as { x?: number; y?: number; t: Command }[];
  // trim/color records carry no coordinates in the legacy file; they inherit the needle position.
  let px = 0;
  let py = 0;
  const records = legacy.map((r) => {
    if (typeof r.x === 'number' && typeof r.y === 'number') {
      px = r.x;
      py = r.y;
    }
    return rec(r.t, px, py);
  });
  records.push(at('end', records));
  return {
    records,
    threads: [
      thread([40, 90, 200], 'blue'),
      thread([200, 30, 40], 'red'),
      thread([30, 30, 30], 'black'),
    ],
  };
}

export function buildFixture(name: FixtureName): StitchPlan {
  switch (name) {
    case 'square': {
      const rs = squareStitches(-100, -100);
      rs.push(at('end', rs));
      return { records: rs, threads: [thread([200, 30, 40], 'red')] };
    }
    case 'two-color-trim': {
      const rs = squareStitches(-100, -100);
      rs.push(at('trim', rs), at('color', rs));
      rs.push(...squareStitches(200, -100));
      rs.push(at('end', rs));
      return {
        records: rs,
        threads: [thread([200, 30, 40], 'red'), thread([40, 90, 200], 'blue')],
      };
    }
    case 'long-jump':
      return {
        records: [
          rec('stitch', -500, -500),
          rec('jump', 500, 500),
          rec('stitch', 500, 500),
          rec('end', 500, 500),
        ],
        threads: [thread([30, 30, 30], 'black')],
      };
    case 'negative-offcenter': {
      const rs = squareStitches(-900, -900);
      rs.push(at('end', rs));
      return { records: rs, threads: [thread([30, 140, 60], 'green')] };
    }
    case 'same-color-twice': {
      const rs = squareStitches(-100, -100, 100);
      rs.push(at('trim', rs), at('color', rs));
      rs.push(...squareStitches(100, -100, 100));
      rs.push(at('end', rs));
      return { records: rs, threads: [thread([200, 30, 40], 'red'), thread([200, 30, 40], 'red')] };
    }
    case 'many-colors': {
      const rs: StitchRecord[] = [];
      const threads: Thread[] = [];
      for (let i = 0; i < 20; i++) {
        if (i > 0) rs.push(at('trim', rs), at('color', rs));
        // Distinct colors; blocks laid out in a 5-wide grid of 10 mm squares.
        const bx = (i % 5) * 150 - 300;
        const by = Math.floor(i / 5) * 150 - 300;
        rs.push(...squareStitches(bx, by, 100));
        threads.push(
          thread([(i * 12 + 7) % 256, (i * 53 + 31) % 256, (i * 97 + 101) % 256], `c${i}`),
        );
      }
      rs.push(at('end', rs));
      return { records: rs, threads };
    }
    case 'empty':
      return { records: [rec('end', 0, 0)], threads: [] };
    case 'single-stitch':
      return {
        records: [rec('stitch', 50, 30), rec('end', 50, 30)],
        threads: [thread([30, 30, 30], 'black')],
      };
    case 'edge-commands':
      // Raw, deliberately odd command order; normalization is expected from encode().
      return {
        records: [
          rec('trim', 0, 0), // leading trim
          rec('color', 0, 0), // leading color
          rec('stitch', 0, 0),
          rec('stitch', 20, 0),
          rec('stitch', 40, 0),
          rec('trim', 40, 0), // trim + trim
          rec('trim', 40, 0),
          rec('jump', 100, 0),
          rec('stitch', 100, 0),
          rec('stitch', 120, 0),
          rec('trim', 120, 0), // color right after trim
          rec('color', 120, 0),
          rec('stitch', 200, 0),
          rec('stitch', 220, 0), // no final trim before end
          rec('end', 220, 0),
        ],
        // One thread per raw block: the leading color makes block 0 empty (placeholder thread).
        threads: [
          thread([128, 128, 128], 'placeholder'),
          thread([200, 30, 40], 'red'),
          thread([40, 90, 200], 'blue'),
        ],
      };
    case 'jump-only':
      // One color whose only record is a jump (Review Focus 3): nothing is sewn.
      return {
        records: [rec('jump', 150, -80), rec('end', 150, -80)],
        threads: [thread([30, 140, 60], 'green')],
      };
    case 'legacy-sample':
      return legacySample();
  }
}
