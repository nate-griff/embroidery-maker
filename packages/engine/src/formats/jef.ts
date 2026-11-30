// Ported from pyembroidery 1.5.1 JefWriter.py and JefReader.py (MIT)
import type { RGB, StitchPlan, StitchRecord, Thread } from '../plan/types';
import { ByteReader, ByteWriter } from './bytes';
import { encodePlan, type EncodeOptions } from './encoder';
import { patternBounds } from './pec';
import { JEF_THREADS } from './threads/jef';
import { nearestThreadIndex } from './threads/nearest';
import { deltasOf, roundHalfEven } from './util';

/** JefWriter.py: FULL_JUMP = True, MAX_JUMP_DISTANCE = MAX_STITCH_DISTANCE = 127. */
const JEF_OPTIONS: EncodeOptions = {
  maxStitch: 127,
  maxJump: 127,
  trimMode: 'command',
  fullJump: true,
  colorMode: 'command',
};

/** JefWriter `trim_at` default: a trim is written as this many zero jumps (trims are always on). */
const TRIM_JUMPS = 3;
/** JefReader `trim_distance` default (3 mm) in 0.1 mm units. */
const TRIM_DISTANCE = 30;
/** Stored when no date is given, so output is reproducible (pyembroidery uses the current time). */
const DEFAULT_DATE = '20000101000000';
const HEADER_SIZE = 0x74;

// Hoop codes (JefWriter HOOP_*).
const HOOP_110X110 = 0;
const HOOP_50X50 = 1;
const HOOP_140X200 = 2;
const HOOP_126X110 = 3;
const HOOP_200X200 = 4;

export interface JefWriteOptions {
  /** The header time stamp: a 14 digit "YYYYMMDDHHMMSS" string, or a Date (read as UTC). */
  date?: string | Date;
}

const signed8 = (b: number): number => (b << 24) >> 24;
const filler = (i: number): Thread => ({ rgb: [128, 128, 128], name: `Color ${i + 1}` });

/** JefWriter.get_jef_hoop_size, for a design `width` x `height` in 0.1 mm. */
export function jefHoopCode(width: number, height: number): number {
  if (width < 500 && height < 500) return HOOP_50X50;
  if (width < 1260 && height < 1100) return HOOP_126X110;
  if (width < 1400 && height < 2000) return HOOP_140X200;
  if (width < 2000 && height < 2000) return HOOP_200X200;
  return HOOP_110X110;
}

function dateString(date: string | Date | undefined): string {
  if (date === undefined) return DEFAULT_DATE;
  if (typeof date === 'string') {
    if (!/^\d{14}$/.test(date)) throw new RangeError('JEF date must be 14 digits (YYYYMMDDHHMMSS)');
    return date;
  }
  const p = (v: number, n = 2): string => String(v).padStart(n, '0');
  return (
    p(date.getUTCFullYear(), 4) +
    p(date.getUTCMonth() + 1) +
    p(date.getUTCDate()) +
    p(date.getUTCHours()) +
    p(date.getUTCMinutes()) +
    p(date.getUTCSeconds())
  );
}

const sameRgb = (a: RGB, b: RGB): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/**
 * JefWriter's palette pass: one JEF thread number per color block, plus a 0 for each pair of
 * stops. When two neighbouring, different threads map to the same JEF color the second gets its
 * next closest one; identical neighbours repeat the index. Always in 1..JEF_THREADS.length - 1.
 */
function buildPalette(records: readonly StitchRecord[], threads: readonly Thread[]): number[] {
  const palette: number[] = [];
  let lastIndex: number | null = null;
  let lastThread: Thread | null = null;
  let toggled = false;
  let next = 0;
  records.forEach((r, i) => {
    if (r.cmd === 'color' || (i === 0 && threads.length > 0)) {
      const thread = threads[next] ?? filler(next);
      next++;
      let index = nearestThreadIndex(thread.rgb, JEF_THREADS);
      if (index === lastIndex && lastThread !== null && !sameRgb(lastThread.rgb, thread.rgb)) {
        index = nearestThreadIndex(thread.rgb, JEF_THREADS, new Set([index]));
      }
      if (index < 1 || index >= JEF_THREADS.length) index = lastIndex ?? 1;
      palette.push(index);
      lastIndex = index;
      lastThread = thread;
      toggled = false;
    }
    if (r.cmd === 'stop') {
      toggled = !toggled;
      palette.push(toggled ? 0 : (lastIndex ?? 1));
    }
  });
  return palette;
}

function writeHoopEdge(w: ByteWriter, x: number, y: number): void {
  if (Math.min(x, y) >= 0) w.i32le(x).i32le(y).i32le(x).i32le(y);
  else w.i32le(-1).i32le(-1).i32le(-1).i32le(-1);
}

/**
 * Writes Janome JEF. Unlike pyembroidery's default (trims off) every trim is kept, as
 * `TRIM_JUMPS` zero jumps. The encoder's automatic trim before the end marker is dropped (the end
 * code implies it, and pyembroidery adds none), so a design ends `... stitch, 80 10`.
 */
export function writeJEF(plan: StitchPlan, options: JefWriteOptions = {}): Uint8Array {
  const enc = encodePlan(plan, JEF_OPTIONS);
  let records = enc.records;
  const end = records.length - 1;
  if (end > 0 && records[end - 1]!.cmd === 'trim') {
    records = [...records.slice(0, end - 1), records[end]!];
  }
  const blocks = records.some((r) => r.cmd === 'stitch')
    ? 1 + records.filter((r) => r.cmd === 'color').length
    : 0;
  const threads = [...enc.threads];
  while (threads.length < blocks) threads.push(filler(threads.length));

  const palette = blocks === 0 ? [] : buildPalette(records, threads);
  const colorCount = palette.length;

  let points = 1; // the end marker
  for (const r of records) {
    if (r.cmd === 'stitch') points += 1;
    else if (r.cmd === 'jump' || r.cmd === 'color' || r.cmd === 'stop') points += 2;
    else if (r.cmd === 'trim') points += 2 * TRIM_JUMPS;
  }

  const [minX, minY, maxX, maxY] = patternBounds(records);
  const width = roundHalfEven(maxX - minX);
  const height = roundHalfEven(maxY - minY);
  const halfW = roundHalfEven(width / 2);
  const halfH = roundHalfEven(height / 2);

  const w = new ByteWriter();
  w.u32le(HEADER_SIZE + colorCount * 8).u32le(0x14);
  w.ascii(dateString(options.date), 14).u8(0).u8(0);
  w.u32le(colorCount).u32le(points).u32le(jefHoopCode(width, height));
  w.i32le(halfW).i32le(halfH).i32le(halfW).i32le(halfH);
  writeHoopEdge(w, 550 - halfW, 550 - halfH); // 110 x 110
  writeHoopEdge(w, 250 - halfW, 250 - halfH); // 50 x 50
  writeHoopEdge(w, 700 - halfW, 1000 - halfH); // 140 x 200
  writeHoopEdge(w, 700 - halfW, 1000 - halfH); // custom hoop
  for (const p of palette) w.u32le(p);
  for (let i = 0; i < colorCount; i++) w.u32le(0x0d);

  const deltas = deltasOf(records);
  records.forEach((r, i) => {
    const { dx, dy } = deltas[i]!;
    switch (r.cmd) {
      case 'stitch':
      case 'jump':
      case 'color':
      case 'stop': {
        if (Math.abs(dx) > 127 || Math.abs(dy) > 127) {
          throw new RangeError(`JEF move (${dx}, ${dy}) exceeds 127 units`);
        }
        if (r.cmd === 'jump') w.u8(0x80).u8(0x02);
        else if (r.cmd !== 'stitch') w.u8(0x80).u8(0x01);
        w.u8(dx).u8(-dy);
        break;
      }
      case 'trim':
        for (let k = 0; k < TRIM_JUMPS; k++) w.u8(0x80).u8(0x02).u8(0).u8(0);
        break;
      case 'end':
        break;
    }
  });
  w.u8(0x80).u8(0x10);
  return w.bytes();
}

const jefThread = (index: number): Thread => {
  const t = JEF_THREADS[index % JEF_THREADS.length];
  if (!t) return { rgb: [0, 0, 0], name: 'Unknown', brand: 'Janome', catalog: '000' };
  return { rgb: [...t.rgb], name: t.name, brand: 'Janome', catalog: t.catalog };
};

/** JefReader.read_jef_stitches: the (dx, dy) byte pairs with 0x80 control codes. */
function readStitches(r: ByteReader, palette: (Thread | null)[]): StitchRecord[] {
  const records: StitchRecord[] = [];
  let x = 0;
  let y = 0;
  const add = (cmd: StitchRecord['cmd'], dx = 0, dy = 0): void => {
    x += dx;
    y += dy;
    records.push({ x, y, cmd });
  };
  let colorIndex = 1;
  while (r.remaining >= 2) {
    const b0 = r.u8();
    const b1 = r.u8();
    if (b0 !== 0x80) {
      add('stitch', signed8(b0), -signed8(b1));
      continue;
    }
    if (r.remaining < 2) break;
    const dx = signed8(r.u8());
    const dy = -signed8(r.u8());
    if (b1 === 0x02) add('jump', dx, dy);
    else if (b1 === 0x01) {
      if (palette[colorIndex] === null) {
        add('stop');
        palette.splice(colorIndex, 1); // a 0 entry is a stop, not a thread
      } else {
        add('color');
        colorIndex++;
      }
    } else break; // 0x10 end, or an uncaught control
  }
  add('end');
  return records;
}

/**
 * EmbPattern.interpolate_trims(3, 30, clipping): a run of 3 jumps, or a run moving more than 3 mm,
 * after stitching becomes a trim; runs that end where they began are removed.
 */
function interpolateTrims(records: StitchRecord[]): StitchRecord[] {
  const out = records.map((r) => ({ ...r }));
  let i = -1;
  let x = 0;
  let y = 0;
  let jumpCount = 0;
  let jumpStart = 0;
  let jumpDx = 0;
  let jumpDy = 0;
  let jumping = false;
  let trimmed = true;
  while (i < out.length - 1) {
    i++;
    const s = out[i]!;
    const dx = s.x - x;
    const dy = s.y - y;
    x = s.x;
    y = s.y;
    if (s.cmd === 'stitch') {
      trimmed = false;
      jumping = false;
    } else if (s.cmd === 'color' || s.cmd === 'trim') {
      trimmed = true;
      jumping = false;
    }
    if (s.cmd !== 'jump') continue;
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
      (jumpCount === TRIM_JUMPS ||
        Math.abs(jumpDy) > TRIM_DISTANCE ||
        Math.abs(jumpDx) > TRIM_DISTANCE)
    ) {
      const prev = out[jumpStart - 1];
      out.splice(jumpStart, 0, { x: prev?.x ?? 0, y: prev?.y ?? 0, cmd: 'trim' });
      jumpStart++; // a position was inserted, the jump run has moved
      i++;
      trimmed = true;
    }
    if (jumpDx === 0 && jumpDy === 0) {
      out.splice(jumpStart, i - jumpStart + 1);
      i = jumpStart - 1;
    }
  }
  return out;
}

/**
 * Reads Janome JEF. Threads are the JEF palette colors; a 0 palette entry is a stop. Trims are
 * recovered as pyembroidery does with its `trims` setting on: three jumps, or a jump of over 3 mm,
 * after stitching make a trim, and zero-sum jump runs are removed.
 */
export function readJEF(bytes: Uint8Array): StitchPlan {
  const r = new ByteReader(bytes);
  const stitchOffset = r.u32le();
  r.skip(20);
  const colorCount = r.u32le();
  r.skip(88);
  if (colorCount > (bytes.length - HEADER_SIZE) / 4)
    throw new RangeError('JEF color table is truncated');
  const palette: (Thread | null)[] = [];
  for (let i = 0; i < colorCount; i++) {
    const index = Math.abs(r.i32le());
    palette.push(index === 0 ? null : jefThread(index));
  }
  r.seek(stitchOffset);
  const records = interpolateTrims(readStitches(r, palette));
  const threads = palette.filter((t): t is Thread => t !== null);
  const blocks = records.some((s) => s.cmd === 'stitch')
    ? 1 + records.filter((s) => s.cmd === 'color').length
    : 0;
  while (threads.length < blocks) threads.push(filler(threads.length));
  return { records, threads };
}
