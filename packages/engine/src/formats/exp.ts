// Ported from pyembroidery 1.5.1 ExpWriter.py and ExpReader.py (MIT)
import type { StitchPlan, StitchRecord } from '../plan/types';
import { CorruptFileError } from '../errors';
import { ByteReader, ByteWriter } from './bytes';
import { encode, type EncodeOptions } from './encoder';
import { planFromRecords, deltasOf, signed8 } from './util';

/** ExpWriter.py: FULL_JUMP = True, MAX_JUMP_DISTANCE = MAX_STITCH_DISTANCE = 127. */
const EXP_OPTIONS: EncodeOptions = {
  maxStitch: 127,
  maxJump: 127,
  trimMode: 'command',
  fullJump: true,
  colorMode: 'command',
};

/** Writes Melco EXP: signed (dx, dy) byte pairs, y flipped; 0x80 introduces jump/trim/color. */
export function writeEXP(plan: StitchPlan): Uint8Array {
  const records = encode(plan, EXP_OPTIONS);
  const w = new ByteWriter();
  const deltas = deltasOf(records);
  records.forEach((r, i) => {
    const { dx, dy } = deltas[i]!;
    switch (r.cmd) {
      case 'stitch':
      case 'jump': {
        if (Math.abs(dx) > 127 || Math.abs(dy) > 127) {
          throw new RangeError(`EXP move (${dx}, ${dy}) exceeds 127 units`);
        }
        if (r.cmd === 'jump') w.u8(0x80).u8(0x04);
        w.u8(dx).u8(-dy);
        break;
      }
      case 'trim':
        w.u8(0x80).u8(0x80).u8(0x07).u8(0x00);
        break;
      case 'color':
      case 'stop':
        w.u8(0x80).u8(0x01).u8(0x00).u8(0x00);
        break;
      case 'end':
        break; // EXP has no end marker.
    }
  });
  return w.bytes();
}

/**
 * Reads Melco EXP. Positions are absolute (0.1 mm, y down). EXP stores no colors, so the plan gets
 * one neutral gray placeholder thread per color block (see `placeholderThreads`). Throws
 * CorruptFileError for an odd length.
 */
export function readEXP(bytes: Uint8Array): StitchPlan {
  // EXP has no header or magic; every record is 2 or 4 bytes, so an odd length cannot be EXP.
  if (bytes.length % 2 !== 0) {
    throw new CorruptFileError(`not an EXP file: odd length (${bytes.length} bytes)`);
  }
  const r = new ByteReader(bytes);
  const records: StitchRecord[] = [];
  let x = 0;
  let y = 0;
  const add = (cmd: StitchRecord['cmd'], dx = 0, dy = 0): void => {
    x += dx;
    y += dy;
    records.push({ x, y, cmd });
  };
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
    if (b1 === 0x80) add('trim');
    else if (b1 === 0x02) add('stitch', dx, dy);
    else if (b1 === 0x04) add('jump', dx, dy);
    else if (b1 === 0x01) {
      add('color');
      if (dx !== 0 || dy !== 0) add('jump', dx, dy);
    } else break; // uncaught control
  }
  add('end');
  return planFromRecords(records);
}
