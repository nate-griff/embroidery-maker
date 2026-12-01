import { describe, expect, it } from 'vitest';
import { readDST, writeDST } from '../../src/formats/dst';
import { readJEF, writeJEF } from '../../src/formats/jef';
import { interpolateTrims } from '../../src/formats/util';
import { countCommands, type Command, type StitchPlan, type StitchRecord } from '../../src/index';

/** EmbPattern.interpolate_trims as written in pyembroidery 1.5.1 (splice in a loop, O(n^2)). */
function reference(src: StitchRecord[], jumps: number, distance?: number): StitchRecord[] {
  const s = src.map((r) => ({ ...r }));
  let i = -1;
  let ie = s.length - 1;
  let x = 0;
  let y = 0;
  let jumpCount = 0;
  let jumpStart = 0;
  let jumpDx = 0;
  let jumpDy = 0;
  let jumping = false;
  let trimmed = true;
  while (i < ie) {
    i++;
    const r = s[i]!;
    const dx = r.x - x;
    const dy = r.y - y;
    x = r.x;
    y = r.y;
    if (r.cmd === 'stitch') {
      trimmed = false;
      jumping = false;
    } else if (r.cmd === 'color' || r.cmd === 'trim') {
      trimmed = true;
      jumping = false;
    }
    if (r.cmd !== 'jump') continue;
    if (!jumping) {
      jumpDx = 0;
      jumpDy = 0;
      jumpCount = 0;
      jumpStart = i;
      jumping = true;
    }
    jumpCount++;
    jumpDx += dx;
    jumpDy += dy;
    if (
      !trimmed &&
      (jumpCount === jumps ||
        (distance !== undefined && (Math.abs(jumpDy) > distance || Math.abs(jumpDx) > distance)))
    ) {
      const p = jumpStart > 0 ? s[jumpStart - 1]! : { x: 0, y: 0 };
      s.splice(jumpStart, 0, { x: p.x, y: p.y, cmd: 'trim' });
      jumpStart++;
      i++;
      ie++;
      trimmed = true;
    }
    if (jumpDx === 0 && jumpDy === 0) {
      s.splice(jumpStart, i + 1 - jumpStart);
      i = jumpStart - 1;
      ie = s.length - 1;
    }
  }
  return s;
}

/** Deterministic pseudo-random record soup, heavy on jumps, stops and zero-sum runs. */
function soup(seed: number, n: number): StitchRecord[] {
  let state = seed;
  const rand = (k: number): number => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state % k;
  };
  const cmds: Command[] = ['stitch', 'stitch', 'jump', 'jump', 'jump', 'trim', 'color', 'stop'];
  const out: StitchRecord[] = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i < n; i++) {
    const cmd = cmds[rand(cmds.length)]!;
    if (cmd === 'stitch' || cmd === 'jump') {
      // Small moves, often cancelling, so zero-sum runs and distance triggers both happen.
      const step = [-40, -4, -2, 0, 2, 4, 40][rand(7)]!;
      x += step;
      y += rand(3) === 0 ? -step : step;
    }
    out.push({ x, y, cmd });
  }
  out.push({ x, y, cmd: 'end' });
  return out;
}

describe('interpolateTrims', () => {
  it('matches the pyembroidery algorithm record for record', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const src = soup(seed, 60);
      expect(interpolateTrims(src, 3), `seed ${seed}, DST`).toEqual(reference(src, 3));
      expect(interpolateTrims(src, 3, 30), `seed ${seed}, JEF`).toEqual(reference(src, 3, 30));
    }
  });

  it('does not modify its input', () => {
    const src = soup(7, 40);
    const copy = src.map((r) => ({ ...r }));
    interpolateTrims(src, 3, 30);
    expect(src).toEqual(copy);
  });
});

/** `n` runs of 8 stitches, each followed by a trim and a move to the next run. */
function manyTrims(n: number): StitchPlan {
  const records: StitchRecord[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i % 100) * 10;
    const y = Math.floor(i / 100) * 10 - 1000;
    for (let k = 0; k < 8; k++) records.push({ x: x + k, y, cmd: 'stitch' });
    records.push({ x: x + 7, y, cmd: 'trim' });
  }
  records.push({ x: 0, y: 0, cmd: 'end' });
  return { records, threads: [{ rgb: [0, 0, 0], name: 'k' }] };
}

describe('trim recovery performance guard', () => {
  const plan = manyTrims(20_000);
  for (const [name, write, read] of [
    ['DST', writeDST, readDST],
    ['JEF', writeJEF, readJEF],
  ] as const) {
    it(`reads 20k trims from ${name} in under a second`, () => {
      const bytes = write(plan);
      const t0 = performance.now();
      const back = read(bytes);
      const ms = performance.now() - t0;
      expect(countCommands(back).trim).toBeGreaterThanOrEqual(19_999);
      expect(ms).toBeLessThan(1000);
    });
  }
});
