import type { Hoop, StitchPlan } from '@em/engine';
import { describe, expect, it } from 'vitest';
import { SewPlayer, stepSize } from '../../src/export/sewPlayer';
import { recordingContext } from '../canvas/recordingContext';

const hoop: Hoop = { id: 'medium', w: 100, h: 130 };
const measure = { width: () => 0 };
const rec = (cmd: string, x = 0, y = 0) => ({ cmd, x, y }) as StitchPlan['records'][number];
const thread = (rgb: [number, number, number]) => ({ rgb, name: 'x' });

const twoColour: StitchPlan = {
  records: [
    rec('stitch', 0, 0),
    rec('stitch', 100, 0),
    rec('stitch', 100, 100),
    rec('color'),
    rec('stitch', -100, 0),
    rec('stitch', -100, 100),
  ],
  threads: [thread([200, 0, 0]), thread([0, 0, 200])],
};

function setup(plan: StitchPlan, realistic: boolean) {
  const r = recordingContext(measure);
  const p = new SewPlayer(r.ctx, 760);
  p.reset(plan, hoop, '#8f949b');
  const before = r.calls.length;
  p.drawTo(Infinity, realistic);
  return { r, p, after: r.calls.slice(before) };
}

describe('stepSize', () => {
  it('is ceil(records / (speed * 60)), at least 1', () => {
    expect(stepSize(10800, 18)).toBe(10);
    expect(stepSize(10800, 40)).toBe(5);
    expect(stepSize(10800, 7)).toBe(26);
    expect(stepSize(3, 18)).toBe(1);
    expect(stepSize(0, 18)).toBe(1);
  });
});

describe('SewPlayer', () => {
  it('reset paints the background, the fabric hoop and its dashed edge', () => {
    const r = recordingContext(measure);
    new SewPlayer(r.ctx, 760).reset(twoColour, hoop, '#4f6f95');
    expect(r.of('fillRect')[0]!.state.fillStyle).toBe('#f4efe9');
    expect(r.of('fillRect')[0]!.args).toEqual([0, 0, 760, 760]);
    expect(r.of('fill')[0]!.state.fillStyle).toBe('#4f6f95');
    const edge = r.of('stroke')[0]!;
    expect(edge.state.strokeStyle).toBe('#bfae9c');
    expect(edge.state.dash).toEqual([6, 5]);
    expect(edge.state.lineWidth).toBe(1.5);
  });

  it('scales a 0.1 mm record by (size - 30) / (max(w, h) * 10)', () => {
    const { after } = setup(twoColour, false);
    const k = 730 / 1300;
    const first = after.find((c) => c.op === 'lineTo')!;
    expect(first.args[0]).toBeCloseTo(380 + 100 * k);
    expect(first.args[1]).toBeCloseTo(380);
    expect(first.state.lineWidth).toBeDefined();
  });

  it('draws both threads in their colours and ends on the second (thread index 1)', () => {
    const { p, after } = setup(twoColour, false);
    const styles = new Set(after.filter((c) => c.op === 'stroke').map((c) => c.state.strokeStyle));
    expect(styles).toEqual(new Set(['rgb(200,0,0)', 'rgb(0,0,200)']));
    expect(p.thread).toBe(1);
    expect(p.pos).toBe(twoColour.records.length);
  });

  it('draws no line across a trim, a jump or a stop', () => {
    for (const gap of ['trim', 'jump']) {
      const plan: StitchPlan = {
        records: [
          rec('stitch', 0, 0),
          rec('stitch', 10, 0),
          rec(gap, 500, 500),
          rec('stitch', 520, 500),
        ],
        threads: [thread([1, 2, 3])],
      };
      const { after } = setup(plan, false);
      // trim lifts the needle; a jump moves it, so the next stitch draws from the jump point
      const lines = after.filter((c) => c.op === 'lineTo');
      expect(lines).toHaveLength(gap === 'trim' ? 1 : 2);
    }
    const plan: StitchPlan = {
      records: [rec('stitch', 0, 0), rec('stop', 0, 0), rec('stitch', 10, 0)],
      threads: [thread([1, 2, 3])],
    };
    expect(setup(plan, false).after.filter((c) => c.op === 'lineTo')).toHaveLength(1);
  });

  it('trim between two stitches: the second run starts fresh', () => {
    const plan: StitchPlan = {
      records: [rec('stitch', 0, 0), rec('trim'), rec('stitch', 500, 500)],
      threads: [thread([1, 2, 3])],
    };
    expect(setup(plan, false).after.filter((c) => c.op === 'lineTo')).toHaveLength(0);
  });

  it('realistic draws two strokes per stitch (shadow then highlight), flat draws one', () => {
    const real = setup(twoColour, true).after.filter((c) => c.op === 'stroke');
    const flat = setup(twoColour, false).after.filter((c) => c.op === 'stroke');
    // 4 stitched segments: 0-1, 1-2 and -100,0 - -100,100... plus none across the colour change
    expect(flat).toHaveLength(3);
    expect(real).toHaveLength(6);
    const lw = Math.max(0.8, 4 * (730 / 1300));
    expect(real[0]!.state.strokeStyle).toBe('rgb(136,0,0)');
    expect(real[0]!.state.lineWidth).toBeCloseTo(lw);
    expect(real[1]!.state.strokeStyle).toBe('rgb(219,89,89)');
    expect(real[1]!.state.lineWidth).toBeCloseTo(lw * 0.38);
    expect(flat[0]!.state.lineWidth).toBeCloseTo(lw * 0.9);
  });

  it('drawTo continues from where it left off', () => {
    const { p, r } = setup({ ...twoColour }, false);
    const n = r.of('stroke').length;
    p.drawTo(Infinity, false);
    expect(r.of('stroke')).toHaveLength(n);
    p.reset(twoColour, hoop, '#fff');
    expect(p.pos).toBe(0);
    expect(p.thread).toBe(0);
  });
});
