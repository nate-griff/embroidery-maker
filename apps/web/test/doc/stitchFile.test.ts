import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FORMATS,
  readEmbroidery,
  writeEmbroidery,
  type Command,
  type StitchPlan,
  type StitchRecord,
} from '@em/engine';
import { openStitchFile } from '../../src/doc/readStitchFile';
import { DEFAULT_THREADS, STITCH_EXTENSIONS, stitchesFromPlan } from '../../src/doc/stitchFile';
import { resetEditor, useEditor } from '../../src/state/store';

beforeEach(() => resetEditor());
afterEach(() => vi.restoreAllMocks());

/** A two-colour square of 300 stitches, 0.1 mm records, 60 mm a side. */
function squarePlan(): StitchPlan {
  const records: StitchRecord[] = [];
  const corners = [
    [0, 0],
    [600, 0],
    [600, 600],
    [0, 600],
    [0, 0],
  ] as const;
  for (let n = 0; n < 300; n++) {
    const t = (n / 300) * 4;
    const side = Math.min(3, Math.floor(t));
    const f = t - side;
    const a = corners[side]!;
    const b = corners[side + 1]!;
    if (n === 150)
      records.push({
        x: Math.round(a[0] + (b[0] - a[0]) * f),
        y: Math.round(a[1] + (b[1] - a[1]) * f),
        cmd: 'color',
      });
    records.push({
      x: Math.round(a[0] + (b[0] - a[0]) * f),
      y: Math.round(a[1] + (b[1] - a[1]) * f),
      cmd: 'stitch',
    });
  }
  records.push({ x: 0, y: 0, cmd: 'end' });
  return {
    records,
    threads: [
      { rgb: [200, 30, 40], name: 'Red' },
      { rgb: [40, 90, 200], name: 'Blue' },
    ],
  };
}

const roundTrip = (fmt: 'pes' | 'dst' | 'exp') =>
  readEmbroidery(`rose.${fmt}`, writeEmbroidery(fmt, squarePlan()));

const codes = (data: readonly number[]) => data.filter((_, i) => i % 3 === 2);

describe('stitchesFromPlan', () => {
  it('reads a PES design into a centred object with the thread colours', () => {
    const plan = roundTrip('pes');
    const o = stitchesFromPlan(plan, 'rose', FORMATS.pes.storesColors)!;
    expect(o.data.length % 3).toBe(0);
    const c = codes(o.data);
    expect(c.filter((k) => k === 0).length).toBeGreaterThanOrEqual(300);
    const xs = o.data.filter((_, i) => i % 3 === 0);
    expect(Math.abs(Math.min(...xs) + Math.max(...xs))).toBeLessThanOrEqual(1);
    expect(o.colors).toEqual(plan.threads.map((t) => t.rgb));
    expect(c.at(-1)).not.toBe(3);
    expect(o).toMatchObject({ x: 0, y: 0, rot: 0, flip: false, scale: 1, name: 'rose' });
  });

  it.each(['dst', 'exp'] as const)('gives a %s file the default threads in turn', (fmt) => {
    const o = stitchesFromPlan(roundTrip(fmt), 'rose', FORMATS[fmt].storesColors)!;
    expect(o.colors).toEqual([DEFAULT_THREADS[0], DEFAULT_THREADS[1]]);
  });

  it('turns a stop into a colour change and drops an end record', () => {
    const rec = (cmd: Command, x: number): StitchRecord => ({ x, y: 0, cmd });
    const plan: StitchPlan = {
      records: [
        rec('stitch', 0),
        rec('stitch', 10),
        rec('stop', 10),
        rec('stitch', 20),
        rec('end', 20),
      ],
      threads: [{ rgb: [1, 2, 3], name: 'a' }],
    };
    const o = stitchesFromPlan(plan, 'p', true)!;
    expect(codes(o.data)).toEqual([0, 0, 3, 0]);
    expect(o.colors).toHaveLength(2);
  });

  it('keeps one colour per block: colors.length is the colour changes + 1', () => {
    const rec = (cmd: Command, x: number): StitchRecord => ({ x, y: 0, cmd });
    const plans: StitchPlan[] = [
      roundTrip('pes'),
      roundTrip('dst'),
      roundTrip('exp'),
      {
        // Leading, doubled and trailing changes, and a stop.
        records: [
          rec('color', 0),
          rec('stitch', 0),
          rec('color', 0),
          rec('color', 0),
          rec('stitch', 10),
          rec('stop', 10),
          rec('stitch', 20),
          rec('color', 20),
          rec('end', 20),
        ],
        threads: [1, 2, 3, 4].map((v) => ({
          rgb: [v, v, v] as [number, number, number],
          name: `t${v}`,
        })),
      },
    ];
    for (const plan of plans) {
      for (const stores of [true, false]) {
        const o = stitchesFromPlan(plan, 'p', stores)!;
        const changes = codes(o.data).filter((k) => k === 3).length;
        expect(o.colors).toHaveLength(changes + 1);
      }
    }
  });

  it('is null when the plan has no stitch', () => {
    const plan: StitchPlan = { records: [{ x: 0, y: 0, cmd: 'jump' }], threads: [] };
    expect(stitchesFromPlan(plan, 'p', false)).toBeNull();
  });
});

describe('STITCH_EXTENSIONS', () => {
  it("lists the engine's file types, in its order", () => {
    expect(STITCH_EXTENSIONS).toEqual(Object.values(FORMATS).map((f) => `.${f.ext}`));
  });
});

describe('openStitchFile', () => {
  it('returns null for an empty file, a picture, an unknown or missing extension', () => {
    expect(openStitchFile('x.dst', new Uint8Array())).toBeNull();
    expect(openStitchFile('x.pes', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]))).toBeNull();
    expect(openStitchFile('x.art', writeEmbroidery('dst', squarePlan()))).toBeNull();
    expect(openStitchFile('x', writeEmbroidery('dst', squarePlan()))).toBeNull();
  });

  it('logs an unexpected error but not a corrupt or unsupported file', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(openStitchFile('x.pes', new Uint8Array([1, 2, 3]))).toBeNull();
    expect(openStitchFile('x.art', new Uint8Array([1, 2, 3]))).toBeNull();
    expect(log).not.toHaveBeenCalled();
    vi.spyOn(useEditor, 'getState').mockImplementation(() => {
      throw new TypeError('a coding error');
    });
    expect(openStitchFile('rose.pes', writeEmbroidery('pes', squarePlan()))).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toBeInstanceOf(TypeError);
  });

  it('names the object after the file and fits a small design', () => {
    const r = openStitchFile('rose.pes', writeEmbroidery('pes', squarePlan()))!;
    expect(r.object.name).toBe('rose');
    expect(r.tooBig).toBe(false);
  });

  it('flags a 300 mm design on the Medium hoop as too big', () => {
    useEditor.getState().setHoop('medium');
    const big = squarePlan();
    for (const q of big.records) {
      q.x *= 5;
      q.y *= 5;
    }
    // Keep stitches short enough for the writer.
    const records: StitchRecord[] = [];
    for (let i = 0; i < big.records.length; i++) {
      const q = big.records[i]!;
      const p = records.at(-1);
      if (p && q.cmd === 'stitch' && p.cmd !== 'color') {
        const n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 100);
        for (let k = 1; k < n; k++) {
          records.push({
            x: Math.round(p.x + ((q.x - p.x) * k) / n),
            y: Math.round(p.y + ((q.y - p.y) * k) / n),
            cmd: 'stitch',
          });
        }
      }
      records.push(q);
    }
    const r = openStitchFile('big.dst', writeEmbroidery('dst', { ...big, records }))!;
    expect(r.object.baseW).toBeGreaterThan(130);
    expect(r.tooBig).toBe(true);
  });
});
