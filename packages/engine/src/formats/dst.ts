// Ported from pyembroidery 1.5.1 DstWriter.py and DstReader.py (MIT)
import type { StitchPlan, StitchRecord } from '../plan/types';
import { ByteReader, ByteWriter } from './bytes';
import { encodePlan, type EncodeOptions } from './encoder';
import { sanitizeLabel } from './label';
import { planFromRecords, roundedDeltas } from './util';

/** DstWriter.py: FULL_JUMP = False, max jump/stitch 121, trim = 3 jumps (trim_at = 3). */
const DST_OPTIONS: EncodeOptions = {
  maxStitch: 121,
  maxJump: 121,
  trimMode: 'jumps',
  jumpsPerTrim: 3,
  fullJump: false,
  colorMode: 'command',
};
const HEADER_SIZE = 512;
const TRIM_AT = 3;

// Balanced-ternary digits per axis: weight, byte index and the bits for + and - (DstWriter.py).
const X_DIGITS = [
  [81, 2, 2, 3],
  [27, 1, 2, 3],
  [9, 0, 2, 3],
  [3, 1, 0, 1],
  [1, 0, 0, 1],
] as const;
const Y_DIGITS = [
  [81, 2, 5, 4],
  [27, 1, 5, 4],
  [9, 0, 5, 4],
  [3, 1, 7, 6],
  [1, 0, 7, 6],
] as const;

/** Sets the digit bits for `v` in `bytes` (greedy, as in DstWriter.encode_record); false if v is out of range. */
function encodeAxis(
  v: number,
  digits: typeof X_DIGITS | typeof Y_DIGITS,
  bytes: number[],
): boolean {
  for (const [weight, byte, plus, minus] of digits) {
    const limit = (weight - 1) / 2;
    if (v > limit) {
      bytes[byte]! |= 1 << plus;
      v -= weight;
    }
    if (v < -limit) {
      bytes[byte]! |= 1 << minus;
      v += weight;
    }
  }
  return v === 0;
}

/** DstWriter.encode_record for stitch/jump. */
function motionBytes(dx: number, dy: number, jump: boolean): [number, number, number] {
  const bytes = [0, 0, jump ? 0x83 : 0x03];
  if (!encodeAxis(dx, X_DIGITS, bytes))
    throw new RangeError(`DST dx ${dx} exceeds the maximum of 121`);
  if (!encodeAxis(-dy, Y_DIGITS, bytes))
    throw new RangeError(`DST dy ${dy} exceeds the maximum of 121`);
  return [bytes[0]!, bytes[1]!, bytes[2]!];
}

const num = (v: number, width: number): string => String(v).padStart(width, ' ');
const signed = (v: number, width: number): string =>
  `${v >= 0 ? '+' : '-'}${num(Math.abs(v), width)}`;

/** Writes Tajima DST: 512 byte ASCII header, then 3-byte records (trims are three jumps). */
export function writeDST(plan: StitchPlan): Uint8Array {
  const records = encodePlan(plan, DST_OPTIONS).records;
  const pos = roundedDeltas(records);

  // Header fields, as in DstWriter.py. Bounds span every record; counts are records and colors.
  let minX = 0;
  let minY = 0;
  let maxX = 0;
  let maxY = 0;
  pos.forEach((p, i) => {
    if (i === 0) [minX, minY, maxX, maxY] = [p.x, p.y, p.x, p.y];
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  });
  const colors = records.filter((r) => r.cmd === 'color' || r.cmd === 'stop').length;
  const last = pos[pos.length - 1] ?? { x: 0, y: 0 };
  const ax = last.x;
  const ay = -last.y;
  const label = sanitizeLabel(plan.name, 16).padEnd(16, ' ');
  const header =
    `LA:${label}\r` +
    `ST:${num(records.length, 7)}\r` +
    `CO:${num(colors, 3)}\r` +
    `+X:${num(Math.abs(maxX), 5)}\r` +
    `-X:${num(Math.abs(minX), 5)}\r` +
    `+Y:${num(Math.abs(maxY), 5)}\r` +
    `-Y:${num(Math.abs(minY), 5)}\r` +
    `AX:${signed(ax, 5)}\r` +
    `AY:${signed(ay, 5)}\r` +
    `MX:+${num(0, 5)}\r` +
    `MY:+${num(0, 5)}\r` +
    `PD:${'******'}\r` +
    '\x1a';

  const w = new ByteWriter();
  w.ascii(header, HEADER_SIZE, ' ');
  records.forEach((r, i) => {
    const { dx, dy } = pos[i]!;
    switch (r.cmd) {
      case 'stitch':
      case 'jump': {
        const [b0, b1, b2] = motionBytes(dx, dy, r.cmd === 'jump');
        w.u8(b0).u8(b1).u8(b2);
        break;
      }
      case 'color':
      case 'stop':
        w.u8(0).u8(0).u8(0xc3);
        break;
      case 'end':
        w.u8(0).u8(0).u8(0xf3);
        break;
      case 'trim':
        throw new Error('unreachable: the DST encoder turns trims into jumps');
    }
  });
  return w.bytes();
}

const bitOf = (b: number, pos: number): number => (b >> pos) & 1;

function decodeDx(b0: number, b1: number, b2: number): number {
  return (
    bitOf(b2, 2) * 81 -
    bitOf(b2, 3) * 81 +
    bitOf(b1, 2) * 27 -
    bitOf(b1, 3) * 27 +
    bitOf(b0, 2) * 9 -
    bitOf(b0, 3) * 9 +
    bitOf(b1, 0) * 3 -
    bitOf(b1, 1) * 3 +
    bitOf(b0, 0) -
    bitOf(b0, 1)
  );
}

function decodeDy(b0: number, b1: number, b2: number): number {
  const y =
    bitOf(b2, 5) * 81 -
    bitOf(b2, 4) * 81 +
    bitOf(b1, 5) * 27 -
    bitOf(b1, 4) * 27 +
    bitOf(b0, 5) * 9 -
    bitOf(b0, 4) * 9 +
    bitOf(b1, 7) * 3 -
    bitOf(b1, 6) * 3 +
    bitOf(b0, 7) -
    bitOf(b0, 6);
  return -y; // DST is y up.
}

/**
 * EmbPattern.interpolate_trims(trim_at=3, no distance, clipping): DST has no trim command, a trim
 * is a run of jumps after sewing. Inserts a trim before a run's third jump and, when the run
 * returns to where it started, deletes the run's jumps (they only encode the trim).
 */
function interpolateTrims(records: StitchRecord[]): void {
  let i = -1;
  let ie = records.length - 1;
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
    const r = records[i]!;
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
    if (r.cmd === 'jump') {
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
      if (!trimmed && jumpCount === TRIM_AT) {
        const before = records[jumpStart - 1];
        records.splice(jumpStart, 0, { x: before?.x ?? 0, y: before?.y ?? 0, cmd: 'trim' });
        jumpStart++; // the inserted trim shifted the run
        i++;
        ie++;
        trimmed = true;
      }
      if (jumpDx === 0 && jumpDy === 0) {
        records.splice(jumpStart, i + 1 - jumpStart);
        i = jumpStart - 1;
        ie = records.length - 1;
      }
    }
  }
}

/**
 * Reads Tajima DST. Positions are absolute (0.1 mm, y down). Trims are recovered from jump runs
 * (see interpolateTrims). DST stores no colors, so the plan gets one neutral gray placeholder
 * thread per color block (see `placeholderThreads`). Sequin records are read as plain moves.
 */
export function readDST(bytes: Uint8Array): StitchPlan {
  if (bytes.length < HEADER_SIZE)
    throw new RangeError('DST file is shorter than its 512 byte header');
  const r = new ByteReader(bytes);
  let name: string | undefined;
  for (const raw of r.ascii(HEADER_SIZE).split(/[\r\n]/)) {
    const line = raw.trim();
    if (line.length > 3 && line.startsWith('LA:')) name = line.slice(3).trim();
  }
  const records: StitchRecord[] = [];
  let x = 0;
  let y = 0;
  const add = (cmd: StitchRecord['cmd'], dx: number, dy: number): void => {
    x += dx;
    y += dy;
    records.push({ x, y, cmd });
  };
  while (r.remaining >= 3) {
    const b0 = r.u8();
    const b1 = r.u8();
    const b2 = r.u8();
    const dx = decodeDx(b0, b1, b2);
    const dy = decodeDy(b0, b1, b2);
    if ((b2 & 0xf3) === 0xf3) break;
    else if ((b2 & 0xc3) === 0xc3) add('color', dx, dy);
    else if ((b2 & 0x43) === 0x43)
      add('jump', dx, dy); // sequin mode toggle: just a move
    else if ((b2 & 0x83) === 0x83) add('jump', dx, dy);
    else add('stitch', dx, dy);
  }
  add('end', 0, 0);
  interpolateTrims(records);
  return planFromRecords(records, name === '' ? undefined : name);
}
