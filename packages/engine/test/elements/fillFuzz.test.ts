// A small seeded fuzz of stitchFill (final review): random and malformed rings × random params.
// Every case either returns finite stitches or throws InvalidPlanError / InvalidPathError (never
// a plain Error), and leaks no GEOS handle (useCountingGeom checks after each case).

import { describe, expect, it } from 'vitest';
import { stitchFill, type FillContext } from '../../src/elements/fill';
import { InvalidPathError, InvalidPlanError } from '../../src/errors';
import { CORPUS_FRAME, DEFAULT_FILL, type FillParams } from '../../src/fill/types';
import type { Geom } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { useCountingGeom } from '../helpers/countingGeom';

const counter = useCountingGeom();
const geom = (): Geom => counter.geom();

/** mulberry32: a small, fixed-seed generator. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const close = (r: Pt[]): Pt[] => [...r, { ...r[0]! }];

/** A star-ish ring of `n` points around (cx, cy), radii in [r / 3, r]; may self-intersect. */
function star(rand: () => number, cx: number, cy: number, r: number, n: number, wild: boolean) {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = wild ? rand() * 2 * Math.PI : (2 * Math.PI * i) / n;
    const rr = r * (1 / 3 + (2 / 3) * rand());
    pts.push({ x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) });
  }
  return close(pts);
}

function rings(rand: () => number, kind: number): Pt[][] {
  const s = 3 + rand() * 6;
  switch (kind % 8) {
    case 0: // a plain star
      return [star(rand, 0, 0, s, 5 + Math.floor(rand() * 30), false)];
    case 1: // random angles: usually self-intersecting
      return [star(rand, 0, 0, s, 4 + Math.floor(rand() * 12), true)];
    case 2: // a bow-tie
      return [
        close([
          { x: 0, y: 0 },
          { x: s, y: s },
          { x: s, y: 0 },
          { x: 0, y: s },
        ]),
      ];
    case 3: // a shell with holes, one of them outside it
      return [
        star(rand, 0, 0, s, 24, false),
        star(rand, 0, 0, s / 4, 8, false),
        star(rand, s * 3, 0, s / 3, 6, false),
      ];
    case 4: // duplicate rings
      return [star(rand, 0, 0, s, 12, false), star(rand, 0, 0, s, 12, false)];
    case 5: // a subpath under 3 points beside a real ring
      return [
        star(rand, 0, 0, s, 10, false),
        [{ x: s * 2, y: 0 }],
        [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
      ];
    case 6: // zero area
      return [
        close([
          { x: 0, y: 0 },
          { x: s, y: 0 },
          { x: 2 * s, y: 0 },
        ]),
      ];
    default: // a thin sliver
      return [
        close([
          { x: 0, y: 0 },
          { x: s, y: 0.05 },
          { x: s, y: 0.1 },
          { x: 0, y: 0.06 },
        ]),
      ];
  }
}

function params(rand: () => number): FillParams {
  const pick = <T>(...xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const pull = pick(0, 0, 0.1, 0.3);
  return {
    ...DEFAULT_FILL,
    angleDeg: rand() * 360 - 180,
    rowSpacingMM: pick(0.2, 0.25, 0.4, 1),
    endRowSpacingMM: pick(null, null, 0.05, 0.5, 1.5),
    maxStitchLengthMM: pick(1, 3, 4, 8),
    staggers: pick(4, 2, 0),
    skipLast: rand() < 0.3,
    underpath: rand() < 0.6,
    gapFillRows: pick(0, 0, 2, 7),
    pullCompMM: [pull, pull * rand()],
    pullCompPercent: [pick(0, 0, 10), 0],
    expandMM: pick(0, 0, 0.5, -0.5, -20),
    fillUnderlay: rand() < 0.5,
    underlayAnglesDeg: pick(null, [0], [30, 120], [0, 45, 90]),
    underlayInsetMM: pick(-0.2, 0, 0.5, 30),
    underlayUnderpath: rand() < 0.5,
  };
}

describe('stitchFill fuzz (seeded)', { timeout: 120_000 }, () => {
  const CASES = 28;
  for (let c = 0; c < CASES; c++) {
    it(`case ${c}`, () => {
      const rand = rng(0x5eed + c * 7919);
      const rs = rings(rand, c);
      const p = params(rand);
      let result;
      try {
        const ctx: FillContext = { frame: CORPUS_FRAME };
        if (rand() < 0.5) ctx.previousStitch = { x: -20, y: 5 };
        result = stitchFill(rs, p, { rgb: [0, 0, 0], name: 'black' }, geom(), ctx);
      } catch (e) {
        expect(
          e instanceof InvalidPlanError || e instanceof InvalidPathError,
          `case ${c} threw ${String(e)}`,
        ).toBe(true);
        return;
      }
      for (const g of result.groups) {
        expect(g.stitches.length).toBeGreaterThan(0);
        for (const s of g.stitches) {
          expect(Number.isFinite(s.x) && Number.isFinite(s.y), `case ${c} stitch`).toBe(true);
        }
      }
      if (result.groups.length === 0) {
        expect(result.diagnostics.some((d) => d.code === 'not-stitchable')).toBe(true);
      }
    });
  }
});
