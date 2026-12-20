import { describe, expect, it } from 'vitest';
import {
  analyzePrepared,
  analyzeSteps,
  analyzeTrace,
  buildTraceObjects,
  CASE_PAIRS,
  glyphScores,
  GN,
  normGlyph,
  prepareTrace,
  prepareTraceSteps,
  restyleTrace,
  type GlyphEntry,
} from '../../src/picture/letters';
import type { RGB } from '../../src/plan/types';

// A synthetic table: "I" is an I-beam (14 x 30), "O" a square ring (30 x 30), both in font "f1".
const beam = (x: number, y: number): boolean => y < 5 || y >= 25 || (x >= 5 && x < 9);
const ring = (x: number, y: number): boolean => x < 6 || x >= 24 || y < 6 || y >= 24;
function entry(
  ch: string,
  w: number,
  h: number,
  on: (x: number, y: number) => boolean,
): GlyphEntry {
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = on(x, y) ? 1 : 0;
  const g = normGlyph(m, w, h, [0, 0, w - 1, h - 1]);
  return { font: 'f1', ch, bits: g.bits, aspect: g.aspect };
}
const DB = [entry('I', 14, 30, beam), entry('O', 30, 30, ring)];
const PAL: RGB[] = [[200, 30, 40]];
const OPTS = { eps: 1.5, smooth: false };

/** A w x h picture of label 0 shapes on -1, each drawn at an offset. */
function picture(
  w: number,
  h: number,
  draw: (set: (x: number, y: number) => void) => void,
): Int32Array {
  const lab = new Int32Array(w * h).fill(-1);
  draw((x, y) => {
    lab[y * w + x] = 0;
  });
  return lab;
}
const beamAt = (set: (x: number, y: number) => void, ox: number, oy: number) => {
  for (let y = 0; y < 30; y++) for (let x = 0; x < 14; x++) if (beam(x, y)) set(ox + x, oy + y);
};
const ringAt = (set: (x: number, y: number) => void, ox: number, oy: number) => {
  for (let y = 0; y < 30; y++) for (let x = 0; x < 30; x++) if (ring(x, y)) set(ox + x, oy + y);
};

describe('glyph grid', () => {
  it('normGlyph scales to GN x GN and keeps the aspect', () => {
    const g = DB[0] as GlyphEntry;
    expect(g.bits).toHaveLength(GN * GN);
    expect(g.aspect).toBeCloseTo(14 / 30);
    expect(CASE_PAIRS).toBe('cosuvwxzkp');
  });
  it('scores the same shape highest, with plain overlap 1', () => {
    const s = glyphScores((DB[1] as GlyphEntry).bits, 1, DB);
    const o = s.find((q) => q.ch === 'O')!;
    const i = s.find((q) => q.ch === 'I')!;
    expect(o.iou).toBeCloseTo(1);
    expect(o.score).toBeGreaterThan(i.score);
  });
});

describe('analyzeSteps (#110)', () => {
  it('stops before each letter and ends with the same analysis as analyzePrepared', () => {
    // two rows: "IOI" and "O I", five letters in all
    const lab = picture(160, 120, (set) => {
      beamAt(set, 10, 10);
      ringAt(set, 28, 10);
      beamAt(set, 62, 10);
      ringAt(set, 10, 70);
      beamAt(set, 70, 70);
    });
    const prep = prepareTrace(lab, 160, 120, PAL);
    const steps = analyzeSteps(prep, DB, OPTS);
    let stops = 0;
    let r = steps.next();
    while (!r.done) {
      stops++;
      r = steps.next();
    }
    expect(stops).toBeGreaterThanOrEqual(5);
    expect(r.value).toEqual(analyzePrepared(prep, DB, OPTS));
    expect(r.value.words.map((w) => w.text)).toEqual(['IOI', 'O I']);
  });

  it('prepareTraceSteps stops before each region and ends with what prepareTrace gives (#126)', () => {
    const lab = picture(160, 120, (set) => {
      beamAt(set, 10, 10);
      ringAt(set, 28, 10);
      ringAt(set, 10, 70);
    });
    const steps = prepareTraceSteps(lab, 160, 120, PAL);
    let stops = 0;
    let r = steps.next();
    while (!r.done) {
      stops++;
      r = steps.next();
    }
    expect(stops).toBeGreaterThanOrEqual(3);
    expect(r.value).toEqual(prepareTrace(lab, 160, 120, PAL));
  });
});

describe('analyzeTrace', () => {
  it('reads a beam and a ring side by side as the word "IO"', () => {
    const lab = picture(120, 60, (set) => {
      beamAt(set, 10, 10);
      ringAt(set, 28, 10);
    });
    const a = analyzeTrace(lab, 120, 60, PAL, DB, OPTS);
    expect(a.words).toHaveLength(1);
    const w = a.words[0]!;
    expect(w.text).toBe('IO');
    expect(w.conf).toBeGreaterThanOrEqual(0.8);
    expect(w.font).toBe('f1');
    expect(w.color).toEqual(PAL[0]);
    expect(w.box).toEqual([10, 10, 57, 39]);
    expect(a.shapes).toHaveLength(2);
    expect([...w.comps].sort()).toEqual([0, 1]);
  });
  it('puts a space between words that are far apart', () => {
    const lab = picture(160, 60, (set) => {
      beamAt(set, 10, 10);
      beamAt(set, 50, 10);
    });
    const a = analyzeTrace(lab, 160, 60, PAL, DB, OPTS);
    expect(a.words[0]!.text).toBe('I I');
  });
  it('leaves a blob as a shape and finds no words', () => {
    const lab = picture(80, 80, (set) => {
      for (let y = 0; y < 40; y++)
        for (let x = 0; x < 40; x++) if ((x - 20) ** 2 + (y - 20) ** 2 < 400) set(20 + x, 20 + y);
    });
    const a = analyzeTrace(lab, 80, 80, PAL, DB, OPTS);
    expect(a.words).toHaveLength(0);
    expect(a.shapes).toHaveLength(1);
  });
  it('reads no letters from an empty table', () => {
    const lab = picture(120, 60, (set) => beamAt(set, 10, 10));
    expect(analyzeTrace(lab, 120, 60, PAL, [], OPTS).words).toEqual([]);
  });
  it('keeps at most 400 regions and says so', () => {
    const w = 200;
    const lab = picture(w, 200, (set) => {
      for (let n = 0; n < 450; n++) {
        const ox = (n % 20) * 10;
        const oy = Math.floor(n / 20) * 8;
        for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) set(ox + x, oy + y);
      }
    });
    const a = analyzeTrace(lab, w, 200, PAL, [], OPTS);
    expect(a.shapes).toHaveLength(400);
    expect(a.tooMany).toBe(true);
  });
});

describe('buildTraceObjects', () => {
  const HOOP = { w: 100, h: 100 };
  const blob = () =>
    picture(80, 80, (set) => {
      for (let y = 0; y < 40; y++)
        for (let x = 0; x < 40; x++) if ((x - 20) ** 2 + (y - 20) ** 2 < 400) set(20 + x, 20 + y);
    });
  it('makes a traced custom shape with rings inside -0.5..0.5, sized to the hoop', () => {
    const a = analyzeTrace(blob(), 80, 80, PAL, DB, { eps: 1.5, smooth: true });
    const objs = buildTraceObjects(a, 80, 80, HOOP, new Set());
    expect(objs).toHaveLength(1);
    const s = objs[0]!;
    expect(s.type).toBe('shape');
    if (s.type !== 'shape') return;
    expect(s.kind).toBe('custom');
    expect(s.traced).toBe(true);
    expect(s.smooth).toBe(true);
    expect(s.w).toBeCloseTo(75, 0);
    expect(s.color).toEqual(PAL[0]);
    for (const r of s.rings!)
      for (const [x, y] of r) {
        expect(x).toBeGreaterThanOrEqual(-0.5);
        expect(x).toBeLessThanOrEqual(0.5);
        expect(y).toBeGreaterThanOrEqual(-0.5);
        expect(y).toBeLessThanOrEqual(0.5);
      }
  });
  it('makes a text object of a ticked word and shapes of an un-ticked one', () => {
    const lab = picture(120, 60, (set) => {
      beamAt(set, 10, 10);
      ringAt(set, 28, 10);
    });
    const a = analyzeTrace(lab, 120, 60, PAL, DB, OPTS);
    const on = buildTraceObjects(a, 120, 60, HOOP, new Set([0]));
    expect(on).toHaveLength(1);
    const t = on[0]!;
    expect(t.type).toBe('text');
    if (t.type !== 'text') return;
    expect(t.text).toBe('IO');
    expect(t.font).toBe('f1');
    expect(t.clearUnder).toBe('box');
    expect(t.size).toBeGreaterThanOrEqual(4);
    const off = buildTraceObjects(a, 120, 60, HOOP, new Set());
    expect(off.map((o) => o.type)).toEqual(['shape', 'shape']);
  });
  it('gives nothing when nothing is kept', () => {
    const a = analyzeTrace(new Int32Array(100).fill(-1), 10, 10, PAL, DB, OPTS);
    expect(buildTraceObjects(a, 10, 10, HOOP, new Set())).toEqual([]);
  });
  it('restyleTrace changes the outline detail without reading again', () => {
    const a = analyzeTrace(blob(), 80, 80, PAL, DB, { eps: 0.1, smooth: false });
    const b = restyleTrace(a, { eps: 3, smooth: true });
    expect(b.smooth).toBe(true);
    expect(b.shapes[0]!.rings[0]!.length).toBeLessThan(a.shapes[0]!.rings[0]!.length);
  });
});
