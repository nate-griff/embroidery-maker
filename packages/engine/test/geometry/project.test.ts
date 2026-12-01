import { beforeAll, describe, expect, it } from 'vitest';
import { loadGeometry, type Geom } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { LineProjector, lineLength, projectOnto, segmentLengths } from '../../src/geometry/project';
import { loadTrace, toPt, TRACE_CASES } from '../fill/traceFixtures';

let g: Geom;
beforeAll(async () => {
  g = await loadGeometry();
}, 30_000);

/** A seeded PRNG (mulberry32), so a failure reproduces. */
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

/** The line's length is the same double in JS as in GEOS. */
function expectSameLength(line: Pt[]): void {
  const h = g.lineString(line);
  try {
    expect(Object.is(lineLength(line), g.length(h))).toBe(true);
  } finally {
    g.dispose(h);
  }
}

/** Every probe point projects to the same double in JS as in GEOS. */
function expectSame(line: Pt[], probes: Pt[]): void {
  const h = g.lineString(line);
  try {
    const lengths = segmentLengths(line);
    const projector = new LineProjector(line);
    const bad: string[] = [];
    for (const p of probes) {
      const want = g.project(h, p);
      const got = projectOnto(line, lengths, p);
      const indexed = projector.project(p);
      if (!Object.is(got, want)) bad.push(`(${p.x}, ${p.y}): ${got} != ${want}`);
      if (!Object.is(indexed, want)) bad.push(`(${p.x}, ${p.y}): indexed ${indexed} != ${want}`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
  } finally {
    g.dispose(h);
  }
}

/**
 * The line's vertices, segment midpoints, points just off each (about 300 of each, evenly spread
 * on a long line), and random points around it.
 */
function probesFor(line: Pt[], rand: () => number, randomCount: number): Pt[] {
  const out: Pt[] = [];
  const stride = Math.max(1, Math.floor(line.length / 300));
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < line.length; i++) {
    const a = line[i]!;
    x0 = Math.min(x0, a.x);
    y0 = Math.min(y0, a.y);
    x1 = Math.max(x1, a.x);
    y1 = Math.max(y1, a.y);
    if (i % stride !== 0) continue;
    out.push(a, { x: a.x + 1e-9, y: a.y - 1e-9 });
    const b = line[i + 1];
    if (b !== undefined) {
      const t = rand();
      out.push(
        { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) },
      );
    }
  }
  const w = x1 - x0 || 1;
  const hgt = y1 - y0 || 1;
  for (let i = 0; i < randomCount; i++) {
    out.push({ x: x0 - w / 4 + rand() * 1.5 * w, y: y0 - hgt / 4 + rand() * 1.5 * hgt });
  }
  return out;
}

describe('projectOnto and LineProjector', () => {
  it('matches GEOS on hand-made lines: ties, repeated points, a point beyond either end', () => {
    const P = (x: number, y: number): Pt => ({ x, y });
    // a closed square: every corner ties between two segments, and the start ties with the end
    const square = [P(0, 0), P(10, 0), P(10, 10), P(0, 10), P(0, 0)];
    expectSame(square, [P(0, 0), P(5, 5), P(-1, -1), P(10, 10), P(5, 0), P(0, 5), P(11, -3)]);
    // repeated points (zero-length segments) and a line that doubles back on itself
    const odd = [P(0, 0), P(0, 0), P(4, 0), P(4, 0), P(2, 0), P(2, 3), P(2, 3)];
    expectSame(odd, [P(0, 0), P(2, 0), P(3, 1), P(2, 3), P(-5, 0), P(9, 9), P(2, 1.5)]);
    expectSame([P(1, 2), P(3, 4)], [P(0, 0), P(2, 3), P(5, 5), P(3, 2)]);
  });

  it('picks the lowest-index segment among exact ties, however far apart they lie', () => {
    const P = (x: number, y: number): Pt => ({ x, y });
    // a zigzag over the same few segments many times: every probe ties on dozens of segments,
    // spread over the whole tree
    const zig: Pt[] = [];
    for (let k = 0; k < 200; k++) zig.push(P(0, 0), P(10, 0), P(10, 5), P(0, 5));
    zig.push(P(0, 0));
    const rand = rng(3);
    expectSame(zig, probesFor(zig, rand, 300));
    // a long line whose two ends meet again
    const loop: Pt[] = [];
    for (let i = 0; i <= 1000; i++) {
      const t = (i / 1000) * 2 * Math.PI;
      loop.push(P(Math.round(100 * Math.cos(t) * 64) / 64, Math.round(60 * Math.sin(t) * 64) / 64));
    }
    expectSame(loop, probesFor(loop, rand, 500));
  });

  it('gives −1 with no segment, as GEOS’s loop does', () => {
    expect(projectOnto([{ x: 1, y: 1 }], segmentLengths([{ x: 1, y: 1 }]), { x: 0, y: 0 })).toBe(
      -1,
    );
    expect(new LineProjector([{ x: 1, y: 1 }]).project({ x: 0, y: 0 })).toBe(-1);
  });

  // Fix round 2 (re-review I1): a probe far from a small line has distances whose rounding
  // (~eps × the distance) dwarfs a margin taken from the line's coordinates alone
  it('matches GEOS for a probe 1e10 away from two near-tied segments in different leaves', () => {
    const rand = rng(10);
    const bad: string[] = [];
    for (const far of [1e4, 1e8, 1e10, 1e12]) {
      for (let trial = 0; trial < 3000; trial++) {
        const h1 = rand() * 0.5;
        const h2 = h1 + far * 2.3e-16 * rand() * 6;
        const slope = (rand() - 0.5) * 1e-9;
        const bx = 0.3 + rand();
        const line: Pt[] = [
          { x: -0.3 - rand(), y: h1 },
          { x: bx, y: h1 + slope },
        ];
        // 16 segments far below put the second near-horizontal segment in another leaf
        for (let i = 0; i < 16; i++) line.push({ x: bx + (i % 2 ? -0.1 : 0.1), y: -50 - i });
        line.push({ x: -0.3 - rand(), y: h2 }, { x: 0.3 + rand(), y: h2 - slope });
        const p = { x: (rand() - 0.5) * 0.2, y: far };
        const h = g.lineString(line);
        try {
          const want = g.project(h, p);
          const got = new LineProjector(line).project(p);
          if (!Object.is(got, want)) bad.push(`far ${far} trial ${trial}: ${got} != ${want}`);
        } finally {
          g.dispose(h);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('gives −1, as the linear walk does, where no distance is finite', () => {
    // every distance overflows to Infinity, so GEOS's walk never takes a segment (its project is
    // then −1, which Geom.project refuses)
    const big: Pt[] = [
      { x: -1e155, y: 1e155 },
      { x: 1e155, y: -1e155 },
      { x: 1e155, y: 1e155 },
    ];
    const far = { x: -1e155, y: -1e155 };
    expect(projectOnto(big, segmentLengths(big), far)).toBe(-1);
    expect(new LineProjector(big).project(far)).toBe(-1);
    const h = g.lineString(big);
    try {
      expect(() => g.project(h, far)).toThrow(/GEOS project failed/);
    } finally {
      g.dispose(h);
    }
    // and for a point that is not finite
    const line: Pt[] = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ];
    for (const p of [
      { x: NaN, y: 0 },
      { x: Infinity, y: 0 },
    ]) {
      expect(new LineProjector(line).project(p)).toBe(projectOnto(line, segmentLengths(line), p));
    }
  });

  it('matches GEOS on random polylines', { timeout: 60_000 }, () => {
    const rand = rng(37);
    for (let k = 0; k < 80; k++) {
      const n = 2 + Math.floor(rand() * (k % 2 === 0 ? 60 : 2000));
      const line: Pt[] = [];
      // some far from the origin and tiny, where rounding is coarse next to the distances
      const [ox, sc] = k % 4 === 1 ? [1e5, 1e-3] : [0, 1];
      for (let i = 0; i < n; i++) {
        line.push({ x: ox + sc * (rand() * 200 - 100), y: ox + sc * (rand() * 200 - 100) });
      }
      if (k % 3 === 0) line.push(line[0]!);
      expectSame(line, probesFor(line, rand, 200));
    }
  });

  // pullcomp's 29 570-point outline takes ~4 s locally; CI runs ~4x slower
  it.each(TRACE_CASES)(
    'matches GEOS on the %s trace’s outlines (pull-compensated where it has one) and graph nodes',
    { timeout: 60_000 },
    (name) => {
      const t = loadTrace(name);
      const rand = rng(name.length);
      const rings = (t.adjustedShape ?? t.shape).map((r) => r.map(toPt));
      const nodes = [...(t.fillGraph?.built.nodes ?? []), ...(t.travelGraph?.nodes ?? [])].map(
        (n) => ({ x: n[0], y: n[1] }),
      );
      for (const ring of rings) expectSame(ring, [...nodes, ...probesFor(ring, rand, 100)]);
    },
  );
});

describe('lineLength', () => {
  it('is 0 for one point, as a Point’s GEOS length is', () => {
    const h = g.point({ x: 3, y: 4 });
    try {
      expect(lineLength([{ x: 3, y: 4 }])).toBe(g.length(h));
    } finally {
      g.dispose(h);
    }
  });

  it('matches GEOS on random polylines and the trace outlines', () => {
    const rand = rng(11);
    for (let k = 0; k < 200; k++) {
      const n = 2 + Math.floor(rand() * 300);
      const line: Pt[] = [];
      for (let i = 0; i < n; i++) line.push({ x: rand() * 2000 - 1000, y: rand() * 2000 - 1000 });
      expectSameLength(line);
    }
    for (const name of TRACE_CASES) {
      const t = loadTrace(name);
      for (const ring of [...t.shape, ...(t.adjustedShape ?? [])]) expectSameLength(ring.map(toPt));
    }
  });
});
