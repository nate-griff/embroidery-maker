import { describe, expect, it } from 'vitest';
import { DEFAULT_STROKE, stitchStroke } from '../../src/elements/stroke';
import { InvalidPlanError } from '../../src/errors';
import { writeEmbroidery } from '../../src/formats/index';
import type { Pt } from '../../src/geometry/point';
import { validatePlan } from '../../src/plan/validate';
import type { Command, StitchRecord, Thread } from '../../src/plan/types';
import { assemblePlan, assemblePlanDetailed } from '../../src/stitchPlan/assemble';
import { lockStitches } from '../../src/stitchPlan/lockStitch';
import { DEFAULT_LOCK, type StitchGroup } from '../../src/stitchPlan/types';

const P = (x: number, y: number): Pt => ({ x, y });
const red: Thread = { rgb: [255, 0, 0], name: 'red' };
const blue: Thread = { rgb: [0, 0, 255], name: 'blue' };

const group = (pts: Pt[], over: Partial<StitchGroup> = {}): StitchGroup => ({
  color: red,
  stitches: pts,
  lockStart: DEFAULT_LOCK,
  lockEnd: DEFAULT_LOCK,
  ...over,
});
/** Horizontal run from x0 to x1 at y, one stitch per 2.5 mm. */
const hline = (x0: number, x1: number, y = 0): Pt[] => {
  const out: Pt[] = [];
  for (let x = x0; x < x1; x += 2.5) out.push(P(x, y));
  out.push(P(x1, y));
  return out;
};
const cmds = (g: StitchGroup[], o = {}): Command[] => assemblePlan(g, o).records.map((r) => r.cmd);
const rle = (c: Command[]): string => {
  const out: string[] = [];
  for (const x of c) {
    const last = out[out.length - 1];
    if (last && last.startsWith(x + '*')) {
      const n = Number(last.split('*')[1]) + 1;
      out[out.length - 1] = `${x}*${n}`;
    } else out.push(`${x}*1`);
  }
  return out.join(' ');
};

describe('assemblePlan', () => {
  it('one 10 mm line: jump, 5 lock-in, stitches, lock-out; x10 units', () => {
    const plan = assemblePlan([group(hline(0, 10))]);
    // stroke-like stitches: 0, 2.5, 5, 7.5, 10 -> start lock (5, first on s0), then 4 more stitches
    // (s0 duplicate dropped), then end lock (4 points).
    expect(plan.threads).toEqual([red]);
    expect(rle(plan.records.map((r) => r.cmd))).toBe('jump*1 stitch*13');
    const c = plan.records.map((r) => r.cmd);
    expect(c).not.toContain('trim');
    expect(c).not.toContain('color');
    expect(plan.records[0]).toMatchObject({ x: 0, y: 0, cmd: 'jump' });
    const xs = plan.records.map((r) => r.x);
    expect(xs).toContain(25);
    expect(xs).toContain(100);
  });

  it('records are 0.1 mm: a stitch at 2.5 mm reads 25', () => {
    const plan = assemblePlan([group([P(0, 0), P(2.5, 0)], { lockStart: null, lockEnd: null })]);
    expect(plan.records).toEqual([
      { x: 0, y: 0, cmd: 'jump' },
      { x: 0, y: 0, cmd: 'stitch' },
      { x: 25, y: 0, cmd: 'stitch' },
    ]);
  });

  it('two red groups 2 mm apart: no tie, second starts directly', () => {
    const plan = assemblePlan([group(hline(0, 10)), group(hline(12, 22))]);
    expect(plan.records.filter((r) => r.cmd === 'jump')).toHaveLength(1);
    expect(plan.records.filter((r) => r.cmd === 'trim')).toHaveLength(0);
    const i = plan.records.findIndex((r) => r.x === 120);
    expect(plan.records[i]!.cmd).toBe('stitch');
    expect(plan.records[i - 1]!.x).toBe(100);
  });

  it('two red groups 5 mm apart: tie-off, trim, jump, tie-in', () => {
    const g = [group(hline(0, 10)), group(hline(15, 25))];
    const c = cmds(g);
    // jump, 5 lock-in + 4 stitches... then lock-out (4), trim, jump, lock-in(5) + 4, lock-out(4)
    expect(rle(c)).toBe('jump*1 stitch*13 trim*1 jump*1 stitch*13');
    expect(cmds(g, { trimLongJumps: false })).not.toContain('trim');
    expect(rle(cmds(g, { trimLongJumps: false }))).toBe('jump*1 stitch*13 jump*1 stitch*13');
    const plan = assemblePlan(g);
    const t = plan.records.findIndex((r) => r.cmd === 'trim');
    expect(plan.records[t + 1]).toMatchObject({ cmd: 'jump', x: 150, y: 0 });
  });

  it('treats threads with the same rgb as one block even when names differ (upstream ThreadColor.__eq__)', () => {
    const crimson: Thread = { rgb: [255, 0, 0], name: 'crimson', brand: 'other' };
    const plan = assemblePlan([group(hline(0, 10)), group(hline(0, 10, 5), { color: crimson })]);
    expect(plan.threads).toEqual([red]);
    expect(plan.records.some((r) => r.cmd === 'color')).toBe(false);
  });

  it('red then blue: tie-off, color, jump, tie-in, 2 threads', () => {
    const plan = assemblePlan([group(hline(0, 10)), group(hline(0, 10, 5), { color: blue })]);
    expect(plan.threads).toEqual([red, blue]);
    expect(rle(plan.records.map((r) => r.cmd))).toBe('jump*1 stitch*13 color*1 jump*1 stitch*13');
    expect(plan.records.filter((r) => r.cmd === 'trim')).toHaveLength(0);
    const c = plan.records.findIndex((r) => r.cmd === 'color');
    expect(plan.records[c]).toMatchObject({ x: plan.records[c - 1]!.x, y: plan.records[c - 1]!.y });
  });

  it('trimAfter: tie-off then trim, and the next group gets a tie-in even when close', () => {
    const g = [group(hline(0, 10), { trimAfter: true }), group(hline(11, 21))];
    expect(rle(cmds(g))).toBe('jump*1 stitch*13 trim*1 jump*1 stitch*13');
  });

  it('stopAfter: tie-off then stop, next group tie-in', () => {
    const g = [group(hline(0, 10), { stopAfter: true }), group(hline(11, 21))];
    expect(rle(cmds(g))).toBe('jump*1 stitch*13 stop*1 jump*1 stitch*13');
  });

  it('jumpAfter: tie-off then a jump with no trim, near or far (not upstream)', () => {
    const near = [group(hline(0, 10), { jumpAfter: true }), group(hline(11, 21))];
    expect(rle(cmds(near))).toBe('jump*1 stitch*13 jump*1 stitch*13');
    const bare = { lockStart: null, lockEnd: null };
    const far = [group(hline(0, 10), { ...bare, jumpAfter: true }), group(hline(40, 50), bare)];
    expect(rle(cmds(far))).toBe('jump*1 stitch*5 jump*1 stitch*5');
  });

  it('asIs: keeps every stitch, lands on the first with the jump, and marks the records', () => {
    const bare = { lockStart: null, lockEnd: null };
    // 0.05 mm apart: the duplicate filter would drop these in a normal group
    const pts = [P(0, 0), P(0.05, 0), P(0.1, 0), P(2, 0)];
    const g = [group(hline(0, 10), { jumpAfter: true }), group(pts, { ...bare, asIs: true })];
    const { plan, ties, asIs } = assemblePlanDetailed(g);
    expect(rle(plan.records.map((r) => r.cmd))).toBe('jump*1 stitch*13 jump*1 stitch*3');
    const tail = plan.records.slice(-4).map(({ x, y, cmd }) => [cmd, x, y]);
    expect(tail).toEqual([
      ['jump', 0, 0],
      ['stitch', 0.5, 0],
      ['stitch', 1, 0],
      ['stitch', 20, 0],
    ]);
    expect(asIs).toEqual(plan.records.map((_, i) => i >= plan.records.length - 3));
    expect(ties.slice(-4).every((t) => !t)).toBe(true);
  });

  it("a group's minStitchLengthMM drops its own short stitches; 0 or none defers to the plan's (#47)", () => {
    const bare = { lockStart: null, lockEnd: null };
    // 0.3 and 0.4 mm steps: kept under the plan's 0.1 mm, dropped under a 0.5 mm element minimum
    const pts = [P(0, 0), P(0.3, 0), P(0.7, 0), P(3, 0), P(3.4, 0), P(6, 0)];
    const xs = (o: Partial<StitchGroup>) =>
      assemblePlan([group(pts, { ...bare, ...o })])
        .records.filter((r) => r.cmd === 'stitch')
        .map((r) => r.x);
    expect(xs({})).toEqual([0, 3, 7, 30, 34, 60]);
    expect(xs({ minStitchLengthMM: 0 })).toEqual([0, 3, 7, 30, 34, 60]);
    // upstream compares with the previous *kept* stitch: 0.7 mm from 0 is kept
    expect(xs({ minStitchLengthMM: 0.5 })).toEqual([0, 7, 30, 60]);
    // a negative minimum filters nothing (upstream `length <= min` never holds)
    const close = [P(0, 0), P(1, 0), P(1.05, 0), P(3, 0)];
    const keep = (o: Partial<StitchGroup>) =>
      assemblePlan([group(close, { ...bare, ...o })]).records.filter((r) => r.cmd === 'stitch')
        .length;
    expect(keep({})).toBe(3);
    expect(keep({ minStitchLengthMM: -1 })).toBe(4);
    expect(() => assemblePlan([group(pts, { minStitchLengthMM: NaN })])).toThrow(/minStitchLength/);
  });

  it("an element minimum leaves lock stitches and other groups' stitches alone (#47)", () => {
    // a 0.2 mm second group right after the first: its own minimum applies to its stitches only
    const a = group(hline(0, 10));
    const b = group([P(10.2, 0), P(10.4, 0), P(12.5, 0)], { minStitchLengthMM: 0.5 });
    const { plan, ties } = assemblePlanDetailed([a, b], { minStitchLenMM: 0.1 });
    const plain = assemblePlanDetailed([a, { ...b, minStitchLengthMM: undefined }], {
      minStitchLenMM: 0.1,
    });
    // every lock stitch survives in both
    expect(ties.filter(Boolean).length).toBe(plain.ties.filter(Boolean).length);
    expect(plan.records.length).toBeLessThan(plain.plan.records.length);
  });

  it('disableTies gives no lock stitches', () => {
    const plan = assemblePlan([group(hline(0, 10))], { disableTies: true });
    expect(rle(plan.records.map((r) => r.cmd))).toBe('jump*1 stitch*5');
  });

  it('null locks mean no tie for that end', () => {
    const c = cmds([group(hline(0, 10), { lockStart: null })]);
    expect(rle(c)).toBe('jump*1 stitch*9');
  });

  it('forceLock ties off even for a tiny gap; minJumpLengthMM overrides collapse length', () => {
    const near = [group(hline(0, 10), { forceLock: true }), group(hline(11, 21))];
    expect(cmds(near)).toContain('trim');
    const small = [group(hline(0, 10), { minJumpLengthMM: 0.5 }), group(hline(11, 21))];
    expect(cmds(small)).toContain('trim');
    const big = [group(hline(0, 10), { minJumpLengthMM: 20 }), group(hline(15, 25))];
    expect(cmds(big)).not.toContain('trim');
  });

  it('collapseLenMM option', () => {
    const g = [group(hline(0, 10)), group(hline(12, 22))];
    expect(cmds(g, { collapseLenMM: 1 })).toContain('trim');
  });

  it('after assembly no non-lock consecutive stitch pair is within the minimum length', () => {
    const noisy = [P(0, 0), P(0.05, 0), P(0.08, 0), P(2, 0), P(2.05, 0), P(4, 0)];
    const plan = assemblePlan([
      group(noisy, { lockStart: null, lockEnd: null }),
      group(noisy.map((p) => P(p.x, 1))),
    ]);
    const r = plan.records;
    for (let i = 1; i < r.length; i++) {
      if (r[i]!.cmd === 'stitch' && r[i - 1]!.cmd === 'stitch') {
        expect(Math.hypot(r[i]!.x - r[i - 1]!.x, r[i]!.y - r[i - 1]!.y)).toBeGreaterThan(1);
      }
    }
    expect(plan.records.filter((x) => x.cmd === 'stitch' && x.y === 0)).toHaveLength(3);
  });

  it('a closed square stroke ends on its start point with no duplicate consecutive record', () => {
    const sq = [P(0, 0), P(10, 0), P(10, 10), P(0, 10), P(0, 0)];
    const groups = stitchStroke([sq], { ...DEFAULT_STROKE, lockStart: null, lockEnd: null }, red);
    const plan = assemblePlan(groups);
    const r = plan.records;
    expect(r[r.length - 1]).toMatchObject({ x: 0, y: 0, cmd: 'stitch' });
    for (let i = 1; i < r.length; i++) {
      expect(
        r[i]!.x === r[i - 1]!.x && r[i]!.y === r[i - 1]!.y && r[i]!.cmd === r[i - 1]!.cmd,
      ).toBe(false);
      // no near-duplicate either: consecutive stitches are more than 0.1 mm (1 unit) apart (#15)
      if (r[i]!.cmd === 'stitch' && r[i - 1]!.cmd === 'stitch')
        expect(Math.hypot(r[i]!.x - r[i - 1]!.x, r[i]!.y - r[i - 1]!.y)).toBeGreaterThan(1);
    }
  });

  it('a near-duplicate closing point is dropped, so the square ends on one stitch (#15)', () => {
    const sq = [P(0, 0), P(10, 0), P(10, 10), P(0, 10), P(0, 0.04), P(0, 0)];
    const plan = assemblePlan([group(sq, { lockStart: null, lockEnd: null })]);
    const r = plan.records;
    expect(r[r.length - 1]).toMatchObject({ x: 0, y: 0.4, cmd: 'stitch' });
    expect(r[r.length - 2]).toMatchObject({ x: 0, y: 100, cmd: 'stitch' });
  });

  it('rejects a non-finite stitch coordinate with InvalidPlanError (#15)', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(() => assemblePlan([group([P(0, 0), P(bad, 1)])])).toThrow(InvalidPlanError);
      expect(() => assemblePlan([group([P(0, 0), P(1, bad)])])).toThrow(InvalidPlanError);
    }
  });

  it('returns an empty plan for no groups, or only empty groups', () => {
    expect(assemblePlan([])).toEqual({ records: [], threads: [] });
    expect(assemblePlan([group([])])).toEqual({ records: [], threads: [] });
  });

  it('skips empty groups', () => {
    const c = cmds([group([]), group(hline(0, 10)), group([])]);
    expect(rle(c)).toBe('jump*1 stitch*13');
  });

  it('the plan validates and writes', () => {
    const plan = assemblePlan([group(hline(0, 10)), group(hline(0, 10, 5), { color: blue })]);
    expect(() => validatePlan(plan)).not.toThrow();
    expect(() => writeEmbroidery('exp', plan)).not.toThrow();
  });

  it('rejects invalid options', () => {
    expect(() => assemblePlan([group(hline(0, 10))], { collapseLenMM: -1 })).toThrow();
  });

  it('performance: 200 groups of 50 stitches under 500 ms', () => {
    const groups = Array.from({ length: 200 }, (_, i) =>
      group(
        Array.from({ length: 50 }, (_, j) => P(j * 2, i * 3)),
        { color: i % 2 ? red : blue },
      ),
    );
    const t = performance.now();
    assemblePlan(groups);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe('assemblePlanDetailed lock mask (#43)', () => {
  it('is true exactly on the records lockStitches produced, for two groups and two colours', () => {
    const a = hline(0, 10);
    const b = hline(0, 10, 5);
    const { plan, ties } = assemblePlanDetailed([group(a), group(b, { color: blue })]);
    expect(ties).toHaveLength(plan.records.length);
    // Each run of true flags is one lock: start and end of a, then start and end of b.
    const runs: StitchRecord[][] = [];
    plan.records.forEach((rec, k) => {
      if (!ties[k]) return;
      if (k > 0 && ties[k - 1]) runs[runs.length - 1]!.push(rec);
      else runs.push([rec]);
    });
    const lock = (g: Pt[], pos: 'start' | 'end') =>
      lockStitches(g, pos, DEFAULT_LOCK).map((p) => ({ x: p.x * 10, y: p.y * 10 }));
    expect(runs.map((run) => run.map(({ x, y }) => ({ x, y })))).toEqual([
      lock(a, 'start'),
      lock(a, 'end'),
      lock(b, 'start'),
      lock(b, 'end'),
    ]);
    expect(plan.records.filter((_, k) => ties[k]).every((rec) => rec.cmd === 'stitch')).toBe(true);
    expect(ties.some(Boolean)).toBe(true);
  });

  it('assemblePlan returns the same plan', () => {
    const g = [group(hline(0, 10)), group(hline(0, 10, 5), { color: blue })];
    expect(assemblePlanDetailed(g).plan).toEqual(assemblePlan(g));
  });

  it('marks nothing when ties are disabled or the plan is empty', () => {
    const d = assemblePlanDetailed([group(hline(0, 10))], { disableTies: true });
    expect(d.ties.every((t) => !t)).toBe(true);
    expect(d.ties).toHaveLength(d.plan.records.length);
    expect(assemblePlanDetailed([])).toEqual({
      plan: { records: [], threads: [] },
      ties: [],
      asIs: [],
    });
  });
});
