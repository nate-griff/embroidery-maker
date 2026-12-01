// The speedups that are not upstream (R17) must give exactly what measuring everything gives.

import { describe, expect, it } from 'vitest';
import { boxOf, NearestParts, type Box } from '../../src/fill/boxes';
import { intersectRegionWithGrating } from '../../src/fill/grating';
import { ShapeOutlines } from '../../src/fill/stitchGraph';
import { segmentsCross, snapLinesLocally } from '../../src/fill/travelGraph';
import { PIXELS_PER_MM as MM } from '../../src/fill/types';
import type { Geom, GeomHandle } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { ensureMultiLineString } from '../../src/geometry/shapes';
import { useCountingGeom } from '../helpers/countingGeom';
import { loadTrace, polygonFromTrace, TRACE_CASES } from './traceFixtures';

const counter = useCountingGeom();
const geom = (): Geom => counter.geom();

/** A small deterministic generator (mulberry32), so failures can be replayed. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const square = (x0: number, y0: number, s: number): Pt[] => [
  { x: x0, y: y0 },
  { x: x0 + s, y: y0 },
  { x: x0 + s, y: y0 + s },
  { x: x0, y: y0 + s },
  { x: x0, y: y0 },
];

function linesOf(g: Geom, h: GeomHandle): Pt[][] {
  const multi = ensureMultiLineString(g, h);
  try {
    const out: Pt[][] = [];
    const n = g.isEmpty(multi) ? 0 : g.numParts(multi);
    for (let i = 0; i < n; i++) {
      const part = g.part(multi, i);
      try {
        out.push(g.coords(part));
      } finally {
        g.dispose(part);
      }
    }
    return out;
  } finally {
    g.dispose(multi);
  }
}

/** A 60 mm square with a grid of tilted holes. */
function holedShape(g: Geom): GeomHandle {
  const holes: Pt[][] = [];
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      const cx = (5 + 10 * i) * MM;
      const cy = (5 + 10 * j) * MM;
      const r = (1.5 + 0.3 * ((i + j) % 3)) * MM;
      holes.push([
        { x: cx, y: cy - r },
        { x: cx - r, y: cy + 0.2 * r },
        { x: cx, y: cy + r },
        { x: cx + r, y: cy },
        { x: cx, y: cy - r },
      ]);
    }
  }
  return g.polygon(square(0, 0, 60 * MM), holes);
}

describe('snapLinesLocally', () => {
  // build_travel_edges' inputs to the snap (TF:584-588), snapped both ways
  function compare(g: Geom, shape: GeomHandle, angle: number): number {
    const scale = g.area(shape) < 10000 ? 0.5 : 1.0;
    const grating = (a: number, s: number): Pt[][] =>
      intersectRegionWithGrating(g, shape, a, s).flat();
    const handles: GeomHandle[] = [];
    const track = (h: GeomHandle): GeomHandle => (handles.push(h), h);
    try {
      const g1 = track(g.multiLineString(grating(angle + Math.PI / 4, scale * 2 * MM)));
      const g2 = track(g.multiLineString(grating(angle - Math.PI / 4, scale * 2 * MM)));
      const g3 = track(g.multiLineString(grating(angle - Math.PI / 2, scale * Math.sqrt(2) * MM)));
      const diagonal = track(g.symDifference(g1, g2));
      const rest = track(g.difference(g3, g1));
      const whole = linesOf(
        g,
        track(g.snap(rest, track(ensureMultiLineString(g, diagonal)), 0.005)),
      );
      const local = snapLinesLocally(g, linesOf(g, rest), linesOf(g, diagonal), 0.005);
      expect(local).toEqual(whole);
      return whole.length;
    } finally {
      g.dispose(...handles);
    }
  }

  it.each(TRACE_CASES)('gives the whole-grid snap exactly on %s', (name) => {
    const g = geom();
    const t = loadTrace(name);
    const shape = polygonFromTrace(g, t);
    try {
      compare(g, shape, t.input.params.angle);
    } finally {
      g.dispose(shape);
    }
  });

  it.each([0, 0.3, 1.1, -2.2])(
    'gives the whole-grid snap exactly on a holed shape at %s rad',
    (angle) => {
      const g = geom();
      const shape = holedShape(g);
      try {
        expect(compare(g, shape, angle)).toBeGreaterThan(20);
      } finally {
        g.dispose(shape);
      }
    },
  );
});

describe('ShapeOutlines.whichOutline', () => {
  it('picks what measuring every outline picks (first one on a tie)', () => {
    const g = geom();
    const shape = holedShape(g);
    const outlines = new ShapeOutlines(g, shape);
    const next = rng(7);
    try {
      const pts: Pt[] = [];
      for (let k = 0; k < 300; k++)
        pts.push({ x: (next() * 70 - 5) * MM, y: (next() * 70 - 5) * MM });
      // points on outlines and exactly between two holes, where ties happen
      for (const line of outlines.lines) pts.push(line[0]!, line[1]!);
      for (let i = 0; i < 6; i++) pts.push({ x: (10 + 10 * i) * MM, y: 5 * MM });
      for (const pt of pts) {
        const h = g.point(pt);
        let best = 0;
        let bestD = Infinity;
        try {
          outlines.handles.forEach((o, i) => {
            const d = g.distance(o, h);
            if (d < bestD) [best, bestD] = [i, d];
          });
        } finally {
          g.dispose(h);
        }
        expect(outlines.whichOutline(pt)).toBe(best);
      }
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });
});

describe('NearestParts', () => {
  it('finds the brute-force nearest part and distance', () => {
    const next = rng(11);
    // parts are segments; the query is a segment too, measured by GEOS-like exact point distances
    const parts: Pt[][] = [];
    for (let i = 0; i < 400; i++) {
      const x = next() * 100;
      const y = next() * 100;
      parts.push([
        { x, y },
        { x: x + next() * 8 - 4, y: y + next() * 8 - 4 },
      ]);
    }
    parts.push([
      { x: -10, y: -10 },
      { x: 110, y: 110 },
    ]); // one that spans everything
    const index = new NearestParts(parts.map(boxOf));
    const segDist = (a: Pt, b: Pt, p: Pt): number => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = Math.max(
        0,
        Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)),
      );
      return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
    };
    for (let k = 0; k < 500; k++) {
      const q: Pt = { x: next() * 140 - 20, y: next() * 140 - 20 };
      const dist = (i: number): number => segDist(parts[i]![0]!, parts[i]![1]!, q);
      let best = 0;
      let bestD = Infinity;
      parts.forEach((_, i) => {
        const d = dist(i);
        if (d < bestD) [best, bestD] = [i, d];
      });
      const box: Box = [q.x, q.y, q.x, q.y];
      expect(index.nearest(box, dist)).toEqual([best, bestD]);
    }
  });

  it('keeps the lowest index on a tie', () => {
    const boxes: Box[] = [
      [0, 0, 1, 1],
      [5, 5, 6, 6],
      [5, 5, 6, 6],
    ];
    const index = new NearestParts(boxes);
    expect(index.nearest([5.5, 5.5, 5.5, 5.5], (i) => (i === 0 ? 7 : 0))).toEqual([1, 0]);
  });
});

describe('segmentsCross', () => {
  it('agrees with GEOS crosses whenever it answers', () => {
    const g = geom();
    const next = rng(3);
    const grid = (): number => Math.round(next() * 8) / 2; // lattice points make touches and overlaps
    let answered = 0;
    for (let k = 0; k < 3000; k++) {
      const fine = k % 2 === 0;
      const v = (): number => (fine ? next() * 4 : grid());
      const a: Pt[] = [
        { x: v(), y: v() },
        { x: v(), y: v() },
      ];
      const b: Pt[] = [
        { x: v(), y: v() },
        { x: v(), y: v() },
      ];
      const quick = segmentsCross(a, b);
      if (quick === undefined) continue;
      answered++;
      const ha = g.lineString(a);
      const hb = g.lineString(b);
      try {
        expect(quick, JSON.stringify([a, b])).toBe(g.crosses(ha, hb));
      } finally {
        g.dispose(ha, hb);
      }
    }
    expect(answered).toBeGreaterThan(1000);
  });

  it('leaves touching, collinear and longer lines to GEOS', () => {
    const p = (x: number, y: number): Pt => ({ x, y });
    expect(segmentsCross([p(0, 0), p(2, 2)], [p(1, 1), p(3, 0)])).toBeUndefined(); // touch
    expect(segmentsCross([p(0, 0), p(2, 0)], [p(1, 0), p(3, 0)])).toBeUndefined(); // overlap
    expect(segmentsCross([p(0, 0), p(1, 0), p(2, 0)], [p(1, -1), p(1, 1)])).toBeUndefined();
    expect(segmentsCross([p(0, 0), p(2, 2)], [p(0, 2), p(2, 0)])).toBe(true);
    expect(segmentsCross([p(0, 0), p(1, 0)], [p(0, 1), p(1, 1)])).toBe(false);
  });
});
