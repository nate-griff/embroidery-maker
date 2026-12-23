import { beforeAll, describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import type { Geom } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { applyMatrix, type Matrix } from '../../src/geometry/transform';
import { alongPathTransforms } from '../../src/lettering/alongPath';
import { harnessGeometry } from '../corpus/compare';

type BBox = [number, number, number, number];

let geom: Geom;
beforeAll(async () => {
  geom = await harnessGeometry();
});

const p = (x: number, y: number): Pt => ({ x, y });
const g = (bbox: BBox) => ({ bbox });
const close = (a: number, b: number, tol = 1e-9) =>
  expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);
const closePt = (a: Pt, b: Pt, tol = 1e-9) => {
  close(a.x, b.x, tol);
  close(a.y, b.y, tol);
};
/** The rotation of a rigid matrix, radians. */
const angleOf = (m: Matrix) => Math.atan2(m[1], m[0]);
const finite = (ms: Matrix[][][]) => ms.flat(2).every((m) => m.every((v) => Number.isFinite(v)));

const straight = [p(0, 0), p(100, 0)];
// Two glyphs 10 and 8 wide with a 2 gap; the text is 20 wide, its baseline at y 0.
const G1: BBox = [0, -10, 10, 0];
const G2: BBox = [12, -10, 20, 0];
const oneWord = [{ words: [[g(G1), g(G2)]] }];
const twoWords = [{ words: [[g(G1)], [g(G2)]] }];
const opts = { position: 'left', vertical: 'above', linePitchMM: 30 } as const;

describe('alongPathTransforms positions (TAP:142-207, 237-243)', () => {
  it("'left' keeps the glyphs where they are on a straight path at the baseline", () => {
    const { matrices, overflowMM } = alongPathTransforms(oneWord, straight, opts);
    expect(matrices).toHaveLength(1);
    expect(matrices[0]).toHaveLength(1);
    expect(matrices[0]![0]).toHaveLength(2);
    const m2 = matrices[0]![0]![1]!;
    closePt(applyMatrix(m2, p(12, 0)), p(12, 0));
    close(angleOf(m2), 0);
    expect(overflowMM).toBe(0);
  });

  it("'stretch' spreads the slack over glyph and word gaps: glyph 2's left at 92", () => {
    for (const lines of [oneWord, twoWords]) {
      const { matrices } = alongPathTransforms(lines, straight, { ...opts, position: 'stretch' });
      const m2 = matrices[0]!.flat()[1]!;
      closePt(applyMatrix(m2, p(12, 0)), p(92, 0));
      closePt(applyMatrix(matrices[0]![0]![0]!, p(0, 0)), p(0, 0));
    }
  });

  it("'center' puts glyph 1's left at 40, 'right' at 80", () => {
    const c = alongPathTransforms(oneWord, straight, { ...opts, position: 'center' });
    closePt(applyMatrix(c.matrices[0]![0]![0]!, p(0, 0)), p(40, 0));
    closePt(applyMatrix(c.matrices[0]![0]![1]!, p(12, 0)), p(52, 0));
    const r = alongPathTransforms(oneWord, straight, { ...opts, position: 'right' });
    closePt(applyMatrix(r.matrices[0]![0]![0]!, p(0, 0)), p(80, 0));
  });

  it('walks a text whose bbox starts away from 0 from its own left edge', () => {
    const lines = [{ words: [[g([5, -10, 15, 0]), g([17, -10, 25, 0])]] }];
    const { matrices } = alongPathTransforms(lines, [p(3, 4), p(103, 4)], opts);
    closePt(applyMatrix(matrices[0]![0]![0]!, p(5, 0)), p(3, 4));
    closePt(applyMatrix(matrices[0]![0]![1]!, p(17, 0)), p(15, 4));
  });
});

describe('alongPathTransforms on a quarter circle (r 50, a point every 1°)', () => {
  // Starts at (0, 0) heading +x and bends toward +y around the centre (0, 50).
  const arc = Array.from({ length: 91 }, (_, k) => {
    const t = (k * Math.PI) / 180;
    return p(50 * Math.sin(t), 50 - 50 * Math.cos(t));
  });
  // Each 1° chord is c long, so these glyph edges fall on the arc's vertices 0, 10, 12 and 20.
  const c = 100 * Math.sin(Math.PI / 360);
  const lines = [{ words: [[g([0, -10, 10 * c, 0]), g([12 * c, -10, 20 * c, 0])]] }];

  it('rotates each glyph by its first-to-last chord and puts its baseline-left corner on the arc', () => {
    const { matrices } = alongPathTransforms(lines, arc, opts);
    const [m1, m2] = matrices[0]![0]!;
    const chord = (i: number, j: number) =>
      Math.atan2(arc[j]!.y - arc[i]!.y, arc[j]!.x - arc[i]!.x);
    close(angleOf(m1!), chord(0, 10));
    close(angleOf(m2!), chord(12, 20));
    // the tangent at the glyph's start would be 12.5°; the chord is 16°
    expect(Math.abs(angleOf(m2!) - (12.5 * Math.PI) / 180)).toBeGreaterThan(0.05);
    for (const [m, left, k] of [
      [m1!, 0, 0],
      [m2!, 12 * c, 12],
    ] as const) {
      // rigid: a = d, b = -c, unit determinant
      close(m[0], m[3]);
      close(m[1], -m[2]);
      close(m[0] * m[3] - m[1] * m[2], 1);
      const q = applyMatrix(m, p(left, 0));
      closePt(q, arc[k]!);
      close(Math.hypot(q.x, q.y - 50), 50);
    }
  });
});

describe('alongPathTransforms baseline (TAP:209-218)', () => {
  // Line bbox: top -10, bottom 2; baseline (glyph origin row) 0.
  const lines = [{ words: [[g([0, -10, 10, 2]), g([12, -8, 20, 1])]] }];

  it("'above' puts the line's bbox bottom on the path", () => {
    const { matrices } = alongPathTransforms(lines, straight, opts);
    closePt(applyMatrix(matrices[0]![0]![0]!, p(0, 2)), p(0, 0));
    closePt(applyMatrix(matrices[0]![0]![1]!, p(12, 2)), p(12, 0));
  });

  it("'below' puts the line's bbox top on the path", () => {
    const { matrices } = alongPathTransforms(lines, straight, { ...opts, vertical: 'below' });
    closePt(applyMatrix(matrices[0]![0]![0]!, p(0, -10)), p(0, 0));
    closePt(applyMatrix(matrices[0]![0]![1]!, p(12, -10)), p(12, 0));
  });

  it("'baseline' puts y = linePitchMM × i on the path", () => {
    const { matrices } = alongPathTransforms(lines, straight, { ...opts, vertical: 'baseline' });
    closePt(applyMatrix(matrices[0]![0]![0]!, p(0, 0)), p(0, 0));
  });
});

describe('alongPathTransforms several lines', () => {
  // Line 1 laid out 30 below line 0.
  const two = [{ words: [[g([0, -10, 10, 0])]] }, { words: [[g([0, 20, 10, 30])]] }];

  it('throws without geom', () => {
    expect(() => alongPathTransforms(two, straight, opts)).toThrow(InvalidPlanError);
  });

  it("with geom, line 1's baseline is linePitchMM from line 0's, on the +y side", () => {
    const { matrices } = alongPathTransforms(two, straight, { ...opts, linePitchMM: 7 }, geom);
    closePt(applyMatrix(matrices[0]![0]![0]!, p(0, 0)), p(0, 0));
    closePt(applyMatrix(matrices[1]![0]![0]!, p(0, 30)), p(0, 7));
    close(angleOf(matrices[1]![0]![0]!), 0);
  });

  it("'baseline' maps y = linePitchMM onto line 1's offset path", () => {
    const { matrices } = alongPathTransforms(
      two,
      straight,
      { ...opts, vertical: 'baseline', linePitchMM: 7 },
      geom,
    );
    closePt(applyMatrix(matrices[1]![0]![0]!, p(0, 7)), p(0, 7));
  });

  it('a line with no glyph gets no matrices and still counts', () => {
    const lines = [{ words: [[]] }, { words: [[g([0, 20, 10, 30])]] }];
    const { matrices } = alongPathTransforms(lines, straight, { ...opts, linePitchMM: 7 }, geom);
    expect(matrices[0]).toEqual([[]]);
    closePt(applyMatrix(matrices[1]![0]![0]!, p(0, 30)), p(0, 7));
  });

  it('an empty offset curve leaves line 1 in place (TAP:190-192) and overflows by its width', () => {
    // A semicircle of radius 10 offset 15 to its inside (the +offset side) has no curve left.
    const semi = Array.from({ length: 37 }, (_, k) => {
      const t = (k * 5 * Math.PI) / 180;
      return p(10 * Math.cos(t), 10 * Math.sin(t));
    });
    const r = alongPathTransforms(two, semi, { ...opts, linePitchMM: 15 }, geom);
    expect(r.matrices[1]).toEqual([[[1, 0, 0, 1, 0, 0]]]);
    expect(r.overflowMM).toBe(10);
    expect(r.pathMM).toBe(0);
  });
});

describe('alongPathTransforms several lines on a curve (#46)', () => {
  // The quarter circle above: lines offset to the +y side move toward its centre (0, 50).
  const arc = Array.from({ length: 91 }, (_, k) => {
    const t = (k * Math.PI) / 180;
    return p(50 * Math.sin(t), 50 - 50 * Math.cos(t));
  });
  const three = [0, 30, 60].map((dy) => ({ words: [[g([0, dy - 10, 10, dy])]] }));

  it("puts line i's baseline-left corner on the arc of radius 50 − i × linePitchMM", () => {
    const { matrices } = alongPathTransforms(three, arc, { ...opts, linePitchMM: 7 }, geom);
    expect(matrices).toHaveLength(3);
    [50, 43, 36].forEach((radius, i) => {
      const q = applyMatrix(matrices[i]![0]![0]!, p(0, 30 * i));
      close(Math.hypot(q.x, q.y - 50), radius, 1e-3);
    });
  });

  it('follows a multi-part offset curve: a notch the offset cuts in two (#46)', () => {
    // A straight path with a 6 deep notch: offset 3 to its -y side (a negative pitch), GEOS
    // breaks the curve in two at the notch (a MultiLineString).
    const notch = [p(0, 0), p(18, 0), p(20, 6), p(22, 0), p(40, 0)];
    const l = geom.lineString(notch);
    const c = geom.offsetCurve(l, -3);
    try {
      expect(geom.typeOf(c)).toBe('MultiLineString');
      expect(geom.numParts(c)).toBe(2);
    } finally {
      geom.dispose(l, c);
    }
    // line 1: four 8-wide glyphs, 30 below line 0
    const glyphs = [0, 9, 18, 27].map((x) => g([x, 20, x + 8, 30]));
    const lines = [{ words: [[g([0, -10, 8, 0])]] }, { words: [glyphs] }];
    const r = alongPathTransforms(lines, notch, { ...opts, linePitchMM: -3 }, geom);
    expect(finite(r.matrices)).toBe(true);
    expect(r.matrices[1]![0]).toHaveLength(4);
    const segDist = (q: Pt): number =>
      Math.min(
        ...notch.slice(1).map((b, k) => {
          const a = notch[k]!;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const t = Math.max(
            0,
            Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy)),
          );
          return Math.hypot(a.x + t * dx - q.x, a.y + t * dy - q.y);
        }),
      );
    // each glyph's bottom-left corner lands on the curve, 3 from the path, in order along it
    const corners = glyphs.map((gl, k) => applyMatrix(r.matrices[1]![0]![k]!, p(gl.bbox[0], 30)));
    for (const q of corners) close(segDist(q), 3, 1e-6);
    for (let k = 1; k < corners.length; k++)
      expect(corners[k]!.x).toBeGreaterThan(corners[k - 1]!.x);
  });

  it('a zero-length path with two lines stays finite and does not throw', () => {
    const r = alongPathTransforms(three.slice(0, 2), [p(5, 5), p(5, 5)], opts, geom);
    expect(r.matrices).toHaveLength(2);
    expect(finite(r.matrices)).toBe(true);
  });
});

describe('alongPathTransforms edge cases (Review Focus 5)', () => {
  it('a 10 mm path and 20 mm text overflow by 10, with the longest overflow reported', () => {
    const r = alongPathTransforms([{ words: [[g([0, -10, 20, 0])]] }], [p(0, 0), p(10, 0)], opts);
    expect(r.overflowMM).toBe(10);
    expect(r.textMM).toBe(20);
    expect(r.pathMM).toBe(10);
    expect(finite(r.matrices)).toBe(true);
  });

  it('a text that fits does not overflow', () => {
    const r = alongPathTransforms([{ words: [[g([0, -10, 8, 0])]] }], [p(0, 0), p(10, 0)], opts);
    expect(r.overflowMM).toBe(0);
  });

  it('deviation: a one-glyph stretch spaces by 0 and stays finite', () => {
    const { matrices } = alongPathTransforms([{ words: [[g(G1)]] }], straight, {
      ...opts,
      position: 'stretch',
    });
    expect(finite(matrices)).toBe(true);
    closePt(applyMatrix(matrices[0]![0]![0]!, p(0, 0)), p(0, 0));
  });

  it('a zero-length path gives finite matrices at its point', () => {
    for (const position of ['left', 'center', 'right', 'stretch'] as const) {
      const { matrices } = alongPathTransforms(oneWord, [p(5, 5), p(5, 5)], {
        ...opts,
        position,
      });
      expect(finite(matrices)).toBe(true);
      closePt(applyMatrix(matrices[0]![0]![0]!, p(0, 0)), p(5, 5));
    }
  });

  it('throws InvalidPlanError for a path of one point, a non-finite point or pitch', () => {
    expect(() => alongPathTransforms(oneWord, [p(0, 0)], opts)).toThrow(InvalidPlanError);
    expect(() => alongPathTransforms(oneWord, [], opts)).toThrow(InvalidPlanError);
    expect(() => alongPathTransforms(oneWord, [p(0, 0), p(NaN, 1)], opts)).toThrow(
      InvalidPlanError,
    );
    expect(() => alongPathTransforms(oneWord, [p(0, 0), p(Infinity, 1)], opts)).toThrow(
      InvalidPlanError,
    );
    expect(() => alongPathTransforms(oneWord, straight, { ...opts, linePitchMM: NaN })).toThrow(
      InvalidPlanError,
    );
  });

  it('throws InvalidPlanError for an unknown position or vertical alignment', () => {
    expect(() =>
      alongPathTransforms(oneWord, straight, { ...opts, position: 'top' as never }),
    ).toThrow(InvalidPlanError);
    expect(() =>
      alongPathTransforms(oneWord, straight, { ...opts, vertical: 'left' as never }),
    ).toThrow(InvalidPlanError);
  });

  it('upstream quirk: a glyph at a negative distance is measured from the path end (shapely)', () => {
    // 'center' with 20 mm of text on a 10 mm path starts at -5, which shapely reads as 5.
    const { matrices } = alongPathTransforms(oneWord, [p(0, 0), p(10, 0)], {
      ...opts,
      position: 'center',
    });
    closePt(applyMatrix(matrices[0]![0]![0]!, p(0, 0)), p(5, 0));
  });
});
