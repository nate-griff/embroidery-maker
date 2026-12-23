// Ported from pyembroidery 1.5.1 Vp3Writer.py and Vp3Reader.py (MIT)
import type { StitchPlan, StitchRecord, Thread } from '../plan/types';
import { CorruptFileError } from '../errors';
import { ByteReader, ByteWriter } from './bytes';
import { encodePlan, type EncodeOptions } from './encoder';
import { sanitizeAscii } from './label';
import { patternBounds } from './pec';
import {
  filler,
  paddedThreads,
  signed16,
  signed8,
  stopsAsDuplicateColors,
  toInt,
  withoutImplicitEndTrim,
} from './util';

/**
 * Vp3Writer.py: FULL_JUMP = False, MAX_JUMP_DISTANCE = 3200, MAX_STITCH_DISTANCE = 255. Jumps are
 * not stored, so the next stitch carries the move. Trims are stored (80 03) and color changes
 * start a new block.
 */
const VP3_OPTIONS: EncodeOptions = {
  maxStitch: 255,
  maxJump: 3200,
  trimMode: 'command',
  fullJump: false,
  colorMode: 'command',
};

const PRODUCER = 'Produced by     Software Ltd';
/** Longest text field written; the length prefix is 16 bits, this keeps it far below. */
const MAX_TEXT = 255;

/** vp3_write_string_16: a 16 bit byte count, then UTF-16BE without a byte order mark. */
function string16(w: ByteWriter, s: string): void {
  w.u16be(s.length * 2);
  for (let i = 0; i < s.length; i++) w.u16be(s.charCodeAt(i));
}

/** vp3_write_string_8: a 16 bit byte count, then the text. Callers pass printable ASCII only. */
function string8(w: ByteWriter, s: string): void {
  w.u16be(s.length);
  w.ascii(s, s.length);
}

/** vp3_patch_byte_offset: stores the number of bytes written since the 4 byte field at `at`. */
function patchLength(w: ByteWriter, at: number): void {
  w.patchU32be(at, w.length - at - 4);
}

const hexColor = (t: Thread): string =>
  '#' + t.rgb.map((v) => v.toString(16).padStart(2, '0')).join('');

function writeThread(w: ByteWriter, t: Thread): void {
  w.u8(0x01).u8(0x00); // single color, no transition
  w.u24be((t.rgb[0] << 16) | (t.rgb[1] << 8) | t.rgb[2]);
  w.raw([0x00, 0x00, 0x00, 0x05, 0x28]); // no parts, no length, Rayon 40-weight
  string8(w, sanitizeAscii(t.catalog, MAX_TEXT));
  string8(w, sanitizeAscii(t.name, MAX_TEXT) || hexColor(t));
  string8(w, sanitizeAscii(t.brand, MAX_TEXT));
}

function writeStitches(
  w: ByteWriter,
  stitches: readonly StitchRecord[],
  firstX: number,
  firstY: number,
): void {
  w.raw([0x00, 0x01, 0x00]);
  const lengthAt = w.length;
  w.u32be(0);
  w.raw([0x0a, 0xf6, 0x00]);
  let lastX = firstX;
  let lastY = firstY;
  for (const s of stitches) {
    if (s.cmd === 'end') {
      // The machine does not autotrim, so END is written as an explicit trim.
      w.u8(0x80).u8(0x03);
      break;
    }
    if (s.cmd === 'trim') {
      w.u8(0x80).u8(0x03);
      continue;
    }
    if (s.cmd !== 'stitch') continue; // VP3 has no jump or color codes (stops are blocks by now)
    const dx = toInt(s.x - lastX);
    const dy = toInt(s.y - lastY);
    lastX += dx;
    lastY += dy;
    if (dx >= -127 && dx <= 127 && dy >= -127 && dy <= 127) {
      w.u8(dx).u8(dy);
    } else {
      if (Math.abs(dx) > 0x7fff || Math.abs(dy) > 0x7fff) {
        throw new RangeError(`VP3 move (${dx}, ${dy}) exceeds 32767 units`);
      }
      w.u8(0x80).u8(0x01).u16be(dx).u16be(dy).u8(0x80).u8(0x02);
    }
  }
  patchLength(w, lengthAt);
}

function writeColorBlock(
  w: ByteWriter,
  first: boolean,
  centerX: number,
  centerY: number,
  stitches: readonly StitchRecord[],
  thread: Thread,
): void {
  w.raw([0x00, 0x05, 0x00]);
  const lengthAt = w.length;
  w.u32be(0);
  let firstX = 0;
  let firstY = 0;
  let lastX = 0;
  let lastY = 0;
  if (stitches.length > 0) {
    if (!first) {
      firstX = stitches[0]!.x;
      firstY = stitches[0]!.y;
    }
    lastX = stitches[stitches.length - 1]!.x;
    lastY = stitches[stitches.length - 1]!.y;
  }
  w.i32be(toInt(firstX - centerX) * 100);
  w.i32be(toInt(-(firstY - centerY)) * 100);
  writeThread(w, thread);
  w.i32be(toInt(lastX - firstX) * 100);
  w.i32be(toInt(-(lastY - firstY)) * 100);
  writeStitches(w, stitches, firstX, firstY);
  w.u8(0);
  patchLength(w, lengthAt);
}

/** get_as_colorblocks: the records split before each color change, which opens its block. */
function colorBlocks(records: readonly StitchRecord[]): StitchRecord[][] {
  const blocks: StitchRecord[][] = [];
  let from = 0;
  records.forEach((r, i) => {
    if (r.cmd !== 'color') return;
    blocks.push(records.slice(from, i));
    from = i;
  });
  blocks.push(records.slice(from));
  return blocks;
}

/**
 * Writes Husqvarna/Pfaff VP3. Like pyembroidery, END is stored as a trim and the encoder's
 * automatic trim before it is dropped. Missing threads become gray placeholders (pyembroidery
 * picks random colors). Text fields are reduced to printable ASCII so every length prefix equals
 * the byte count. Block start positions are stored relative to the center as it is stored (pyembroidery
 * uses the unrounded center, which shifts a block by half a unit whenever the center is a half).
 * Each stop (an appliqué's pause) is written as a color change to the same thread, so the machine
 * pauses there; pyembroidery drops it (#71). Reading the file back gives a color change there.
 * A plan with nothing to sew still gets pyembroidery's one (gray) block, so pyembroidery opens it;
 * `readVP3` reads that block's thread back as none, as every reader reports no threads without a
 * stitch (#4).
 */
export function writeVP3(plan: StitchPlan): Uint8Array {
  const enc = encodePlan(plan, VP3_OPTIONS);
  const encoded = withoutImplicitEndTrim(plan, enc.records);
  // Deviation (#71): VP3 has no stop code and pyembroidery drops STOP, so the machine would sew an
  // appliqué's tack-down straight after its placement line. A machine pauses at every color block,
  // so each stop starts a new block in a copy of the same thread, as pyembroidery's PES writer does.
  const { records, threads } = stopsAsDuplicateColors(encoded, paddedThreads(encoded, enc.threads));
  const blocks = colorBlocks(records);
  while (threads.length < blocks.length) threads.push(filler(threads.length));

  const [minX, minY, maxX, maxY] = patternBounds(records);
  const width = maxX - minX;
  const height = maxY - minY;
  const centerX = maxX - width / 2;
  const centerY = maxY - height / 2;

  const w = new ByteWriter();
  w.ascii('%vsm%', 5).u8(0);
  string16(w, PRODUCER);

  // write_file
  w.raw([0x00, 0x02, 0x00]);
  const fileAt = w.length;
  w.u32be(0);
  string16(w, ''); // global notes and settings
  w.i32be(toInt(maxX * 100)).i32be(toInt(minY * -100));
  w.i32be(toInt(minX * 100)).i32be(toInt(maxY * -100));
  w.u32be(records.length - 1); // every command but END
  w.u8(0).u8(Math.min(blocks.length, 255)).u8(12).u8(0);
  w.u8(1); // number of designs

  // write_design_block
  w.raw([0x00, 0x03, 0x00]);
  const designAt = w.length;
  w.u32be(0);
  w.i32be(toInt(centerX) * 100).i32be(toInt(centerY) * -100);
  w.u8(0).u8(0).u8(0);
  w.i32be(toInt(width / 2) * -100).i32be(toInt(width / 2) * 100);
  w.i32be(toInt(height / 2) * -100).i32be(toInt(height / 2) * 100);
  w.i32be(toInt(width) * 100).i32be(toInt(height) * 100);
  string16(w, ''); // notes and settings
  w.raw([0x64, 0x64]);
  w.i32be(4096).i32be(0).i32be(0).i32be(4096);
  w.ascii('xxPP', 4).u8(1).u8(0);
  string16(w, PRODUCER);
  w.u16be(blocks.length);
  blocks.forEach((stitches, i) => {
    writeColorBlock(w, i === 0, toInt(centerX), toInt(centerY), stitches, threads[i]!);
  });
  patchLength(w, designAt);
  patchLength(w, fileAt);
  return w.bytes();
}

function skipString(r: ByteReader): void {
  r.skip(r.u16be());
}

function readThread(r: ByteReader): Thread {
  const colors = r.u8();
  r.u8(); // transition
  let color = 0;
  for (let m = 0; m < colors; m++) {
    color = r.u24be();
    r.u8(); // parts
    r.u16be(); // length
  }
  r.u8(); // thread type
  r.u8(); // weight
  const catalog = r.utf8(r.u16be());
  const description = r.utf8(r.u16be());
  const brand = r.utf8(r.u16be());
  const t: Thread = {
    rgb: [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff],
    name: description,
  };
  if (t.name === '') t.name = hexColor(t);
  if (brand !== '') t.brand = brand;
  if (catalog !== '') t.catalog = catalog;
  return t;
}

/**
 * Reads Husqvarna/Pfaff VP3 (Vp3Reader.read). The END command's trim is not returned as a trim
 * record, so a design does not gain a trim every time it is written and read again. Each color
 * block starts with a jump to its stored start position (when that is not where the needle is).
 * Threads are returned only when something is sewn, like every reader here: the placeholder block
 * of a file with no stitch (see `writeVP3`) gives no thread, where pyembroidery reports its color.
 */
export function readVP3(bytes: Uint8Array): StitchPlan {
  if (bytes.length < 5 || String.fromCharCode(...bytes.subarray(0, 5)) !== '%vsm%') {
    throw new CorruptFileError('not a VP3 file (missing %vsm%)');
  }
  const r = new ByteReader(bytes);
  r.skip(5);
  r.skip(1);
  skipString(r); // producer
  r.skip(7);
  skipString(r); // notes
  r.skip(32);
  const centerX = r.i32be() / 100;
  const centerY = -(r.i32be() / 100);
  r.skip(27);
  skipString(r);
  r.skip(24);
  skipString(r); // producer
  const count = r.u16be();

  const records: StitchRecord[] = [];
  const threads: Thread[] = [];
  let x = 0;
  let y = 0;
  const add = (cmd: StitchRecord['cmd'], dx = 0, dy = 0): void => {
    x += dx;
    y += dy;
    records.push({ x, y, cmd });
  };
  const word = (hi: number, lo: number): number => signed16((hi << 8) | lo);

  for (let i = 0; i < count; i++) {
    r.skip(3);
    const blockEnd = r.u32be() + r.position;
    const absX = r.i32be() / 100 + centerX;
    const absY = -(r.i32be() / 100) + centerY;
    if (absX !== x || absY !== y) add('jump', absX - x, absY - y);
    threads.push(readThread(r));
    r.skip(15);
    r.skip(3);
    const data = r.bytes(Math.max(0, blockEnd - r.position));
    let k = 0;
    while (k < data.length - 1) {
      const b0 = data[k]!;
      const b1 = data[k + 1]!;
      k += 2;
      if (b0 !== 0x80) {
        add('stitch', signed8(b0), signed8(b1));
      } else if (b1 === 0x01) {
        if (k + 6 > data.length) break;
        add('stitch', word(data[k]!, data[k + 1]!), word(data[k + 2]!, data[k + 3]!));
        k += 6; // the move and its closing 80 02
      } else if (b1 === 0x03) {
        add('trim');
      }
    }
    if (i + 1 < count) add('color');
  }
  const final = records[records.length - 1];
  if (final?.cmd === 'trim') records.pop();
  add('end');
  return { records, threads: records.some((s) => s.cmd === 'stitch') ? threads : [] };
}
