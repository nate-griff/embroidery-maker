// Ported from pyembroidery 1.5.1 XxxWriter.py and XxxReader.py (MIT)
import type { StitchPlan, StitchRecord, Thread } from '../plan/types';
import { ByteReader, ByteWriter } from './bytes';
import { encodePlan, type EncodeOptions } from './encoder';
import { patternBounds } from './pec';
import { deltasOf, filler, signed8, withoutImplicitEndTrim } from './util';

/**
 * XxxWriter.py: FULL_JUMP = False, ROUND = True, MAX_JUMP_DISTANCE = MAX_STITCH_DISTANCE = 124.
 * The writer stores trims (7F 03) and color changes, so both stay commands.
 */
const XXX_OPTIONS: EncodeOptions = {
  maxStitch: 124,
  maxJump: 124,
  trimMode: 'command',
  fullJump: false,
  colorMode: 'command',
};

/** Where the stitch data starts, and the size of the header before the end-of-stitches offset. */
const STITCHES_AT = 0x100;
/** Colors are padded to this many 4 byte entries. */
const COLOR_SLOTS = 21;

const toInt = Math.trunc;

/**
 * Writes Singer XXX. Like pyembroidery, END stores nothing and no trim is added before it (the
 * encoder's automatic one is dropped). A stitch is written as a signed byte pair whenever it fits
 * (up to 124 units; pyembroidery uses its 7D form from 124, which its own reader returns as a
 * jump). Missing threads become gray placeholders.
 */
export function writeXXX(plan: StitchPlan): Uint8Array {
  const enc = encodePlan(plan, XXX_OPTIONS);
  const records = withoutImplicitEndTrim(plan, enc.records);
  const blocks = records.some((r) => r.cmd === 'stitch')
    ? 1 + records.filter((r) => r.cmd === 'color').length
    : 0;
  const threads = [...enc.threads];
  while (threads.length < blocks) threads.push(filler(threads.length));

  const [minX, minY, maxX, maxY] = patternBounds(records);
  const last = records[records.length - 1]!;

  const w = new ByteWriter();
  // write_xxx_header_b
  w.pad(0x17).u32le(records.length - 1);
  w.pad(0x0c).u32le(threads.length).u16le(0);
  w.u16le(toInt(maxX - minX)).u16le(toInt(maxY - minY));
  w.u16le(toInt(last.x)).u16le(toInt(-last.y));
  w.u16le(toInt(-minX)).u16le(toInt(maxY));
  w.pad(0x42).u16le(0).u16le(0).pad(0x73).u16le(0x20).pad(0x08);

  const endOffsetAt = w.length;
  w.u32le(0);
  const deltas = deltasOf(records);
  for (let i = 0; i < records.length; i++) {
    const r = records[i]!;
    if (r.cmd === 'end') break;
    const { dx, dy } = deltas[i]!;
    if (Math.abs(dx) > 124 || Math.abs(dy) > 124) {
      throw new RangeError(`XXX move (${dx}, ${dy}) exceeds 124 units`);
    }
    if (r.cmd === 'color' || r.cmd === 'stop') w.u8(0x7f).u8(0x08);
    else if (r.cmd === 'trim') w.u8(0x7f).u8(0x03);
    else if (r.cmd === 'jump') w.u8(0x7f).u8(0x01);
    w.u8(dx).u8(-dy);
  }
  w.patchLE(endOffsetAt, w.length, 4);
  w.u8(0x7f).u8(0x7f).u8(0x02).u8(0x14);

  // write_xxx_colors
  w.u8(0).u8(0);
  for (const t of threads) w.u8(0).u8(t.rgb[0]).u8(t.rgb[1]).u8(t.rgb[2]);
  for (let i = threads.length; i < COLOR_SLOTS; i++) w.u32le(0);
  w.u32le(0xffffff00).u8(0).u8(1);
  return w.bytes();
}

/**
 * Reads Singer XXX (XxxReader.read): 7F 01 is a jump, 7F 03 a trim (plus a jump when it carries a
 * move), 7F 08 and 7F 0A..17 a color change, 7F 7F or 7F 18 the end, and the 7D/7E long form a
 * jump. Threads come from the color table after the end marker, as bare colors.
 */
export function readXXX(bytes: Uint8Array): StitchPlan {
  const r = new ByteReader(bytes);
  r.seek(0x27);
  const declared = r.u16le();
  r.seek(STITCHES_AT);

  const records: StitchRecord[] = [];
  let x = 0;
  let y = 0;
  const add = (cmd: StitchRecord['cmd'], dx = 0, dy = 0): void => {
    x += dx;
    y += dy;
    records.push({ x, y, cmd });
  };
  const signed16 = (v: number): number => (v << 16) >> 16;

  while (r.remaining >= 2) {
    const b1 = r.u8();
    if (b1 === 0x7d || b1 === 0x7e) {
      if (r.remaining < 4) break;
      const dx = signed16(r.u16le());
      const dy = signed16(r.u16le());
      add('jump', dx, -dy);
      continue;
    }
    const b2 = r.u8();
    if (b1 !== 0x7f) {
      add('stitch', signed8(b1), -signed8(b2));
      continue;
    }
    if (r.remaining < 2) break;
    const dx = signed8(r.u8());
    const dy = -signed8(r.u8());
    if (b2 === 0x01) add('jump', dx, dy);
    else if (b2 === 0x03) {
      add('trim');
      if (dx !== 0 || dy !== 0) add('jump', dx, dy);
    } else if (b2 === 0x08 || (b2 >= 0x0a && b2 <= 0x17)) add('color');
    else if (b2 === 0x7f || b2 === 0x18) break;
  }
  add('end');

  const blocks = records.some((s) => s.cmd === 'stitch')
    ? 1 + records.filter((s) => s.cmd === 'color').length
    : 0;
  const threads: Thread[] = [];
  if (r.remaining >= 2) {
    r.skip(2);
    for (let i = 0; i < declared && r.remaining >= 4 && threads.length < blocks; i++) {
      const color = r.u32be() & 0xffffff;
      threads.push({
        rgb: [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff],
        name: `Color ${i + 1}`,
      });
    }
  }
  while (threads.length < blocks) threads.push(filler(threads.length));
  return { records, threads };
}
