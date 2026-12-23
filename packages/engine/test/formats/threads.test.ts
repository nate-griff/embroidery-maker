import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { HUS_THREADS } from '../../src/formats/threads/hus';
import { JEF_THREADS } from '../../src/formats/threads/jef';
import { nearestThreadIndex } from '../../src/formats/threads/nearest';
import { PEC_THREADS } from '../../src/formats/threads/pec';
import type { RGB } from '../../src/plan/types';
import { describeOracle, oraclePython } from '../oracle';

describe('thread palettes', () => {
  it('have the pyembroidery 1.5.1 sizes', () => {
    expect(PEC_THREADS).toHaveLength(65);
    expect(JEF_THREADS).toHaveLength(79);
    expect(HUS_THREADS).toHaveLength(29);
  });

  it('only index 0 is a null slot in PEC and JEF; HUS has none', () => {
    expect(PEC_THREADS.flatMap((t, i) => (t === null ? [i] : []))).toEqual([0]);
    expect(JEF_THREADS.flatMap((t, i) => (t === null ? [i] : []))).toEqual([0]);
    expect(HUS_THREADS.flatMap((t, i) => (t === null ? [i] : []))).toEqual([]);
  });

  it('has no undefined entries and well-formed threads', () => {
    for (const table of [PEC_THREADS, JEF_THREADS, HUS_THREADS]) {
      for (const t of table) {
        expect(t).not.toBeUndefined();
        if (t === null) continue;
        expect(t.rgb).toHaveLength(3);
        for (const c of t.rgb) expect(Number.isInteger(c) && c >= 0 && c <= 255).toBe(true);
        expect(t.name.length).toBeGreaterThan(0);
        expect(t.catalog.length).toBeGreaterThan(0);
      }
    }
  });

  it('keeps index positions', () => {
    expect(PEC_THREADS[1]).toEqual({ rgb: [14, 31, 124], name: 'Prussian Blue', catalog: '1' });
    expect(PEC_THREADS[64]?.name).toBe('Applique');
    expect(JEF_THREADS[1]).toEqual({ rgb: [0, 0, 0], name: 'Black', catalog: '002' });
    expect(HUS_THREADS[3]).toEqual({ rgb: [255, 0, 0], name: 'Red', catalog: '014' });
  });
});

describe('nearestThreadIndex', () => {
  // Expected values computed once with pyembroidery 1.5.1 find_nearest_color_index.
  it('maps pure red like pyembroidery', () => {
    expect(nearestThreadIndex([255, 0, 0], PEC_THREADS)).toBe(5);
    expect(nearestThreadIndex([255, 0, 0], JEF_THREADS)).toBe(10);
    expect(nearestThreadIndex([255, 0, 0], HUS_THREADS)).toBe(3);
  });

  it('skips null slots and honours exclude', () => {
    expect(nearestThreadIndex([0, 0, 0], PEC_THREADS)).toBe(20);
    // The runner-up is pyembroidery's answer with the excluded slot set to None.
    expect(nearestThreadIndex([255, 0, 0], PEC_THREADS, new Set([5]))).toBe(28);
    expect(nearestThreadIndex([255, 0, 0], HUS_THREADS, new Set([3]))).toBe(23);
  });

  it('chooses the last of equal minima (pyembroidery uses <=)', () => {
    const t = { rgb: [10, 10, 10] as RGB, name: 'a', catalog: '1' };
    expect(nearestThreadIndex([10, 10, 10], [t, null, t])).toBe(2);
  });

  it('returns -1 when nothing is selectable', () => {
    expect(nearestThreadIndex([1, 2, 3], [null, null])).toBe(-1);
  });
});

describeOracle('nearestThreadIndex vs pyembroidery', () => {
  const colors: RGB[] = [
    [255, 0, 0],
    [10, 85, 163],
    [0, 0, 0],
    [255, 255, 255],
    [128, 128, 128],
    [200, 30, 40],
    [40, 90, 200],
    [1, 2, 3],
  ];
  it('agrees on a handful of colors', () => {
    const code = `
import json,sys
from pyembroidery import EmbThreadPec as P, EmbThreadJef as J, EmbThreadHus as H
from pyembroidery.EmbThread import find_nearest_color_index as f
out=[]
for r,g,b in json.loads(sys.argv[1]):
    c=(r<<16)|(g<<8)|b
    out.append([f(c,m.get_thread_set()) for m in (P,J,H)])
print(json.dumps(out))`;
    const expected = JSON.parse(
      execFileSync(oraclePython(), ['-I', '-c', code, JSON.stringify(colors)], {
        encoding: 'utf8',
      }),
    ) as number[][];
    const actual = colors.map((c) => [
      nearestThreadIndex(c, PEC_THREADS),
      nearestThreadIndex(c, JEF_THREADS),
      nearestThreadIndex(c, HUS_THREADS),
    ]);
    expect(actual).toEqual(expected);
  });

  it('agrees on the runner-up when the nearest slot is excluded', () => {
    const code = `
import json,sys
from pyembroidery import EmbThreadPec as P, EmbThreadJef as J, EmbThreadHus as H
from pyembroidery.EmbThread import find_nearest_color_index as f
out=[]
for r,g,b in json.loads(sys.argv[1]):
    c=(r<<16)|(g<<8)|b
    row=[]
    for m in (P,J,H):
        s=list(m.get_thread_set())
        s[f(c,s)]=None
        row.append(f(c,s))
    out.append(row)
print(json.dumps(out))`;
    const expected = JSON.parse(
      execFileSync(oraclePython(), ['-I', '-c', code, JSON.stringify(colors)], {
        encoding: 'utf8',
      }),
    ) as number[][];
    const actual = colors.map((c) =>
      [PEC_THREADS, JEF_THREADS, HUS_THREADS].map((set) =>
        nearestThreadIndex(c, set, new Set([nearestThreadIndex(c, set)])),
      ),
    );
    expect(actual).toEqual(expected);
  });
});
