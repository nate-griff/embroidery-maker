// Ported from pyembroidery 1.5.1 PecWriter.py and PecReader.py (MIT)
import type { RGB, StitchPlan, StitchRecord, Thread } from '../plan/types';
import { CorruptFileError, TooManyColorsError } from '../errors';
import { ByteReader, ByteWriter } from './bytes';
import { encodePlan, type EncodeOptions } from './encoder';
import { labelName, sanitizeLabel } from './label';
import {
  drawScaled,
  getBlank,
  PEC_ICON_HEIGHT,
  PEC_ICON_STRIDE,
  type Extends,
} from './pecGraphics';
import { buildUniquePalette } from './pecPalette';
import { PEC_THREADS } from './threads/pec';
import { paddedThreads } from './util';

/** PecWriter.py / PesWriter.py: FULL_JUMP = True, MAX_JUMP_DISTANCE = MAX_STITCH_DISTANCE = 2047. */
export const PEC_OPTIONS: EncodeOptions = {
  maxStitch: 2047,
  maxJump: 2047,
  trimMode: 'command',
  fullJump: true,
  colorMode: 'command',
};

const MASK_07_BIT = 0x7f;
const JUMP_CODE = 0x10;
const TRIM_CODE = 0x20;
const FLAG_LONG = 0x80;
/** Size of the PEC header (label, palette) before the stitch block. */
const PEC_HEADER_SIZE = 512;
/** Most threads a PEC header can list. */
const MAX_COLORS = 255;

export interface PecColorInfo {
  /** [count - 1, palette index...], or [] when there are no threads. */
  colorIndexList: number[];
  rgbList: RGB[];
}

/** Records and the thread list kept in step with them, as the PEC/PES writers see the pattern. */
export interface PreparedPec {
  records: StitchRecord[];
  threads: Thread[];
}

/**
 * Encodes for PEC/PES, then EmbPattern.fix_color_count (one thread per sewn block; pyembroidery
 * fills with random colors, this port with deterministic gray placeholders) and
 * interpolate_stop_as_duplicate_color (a stop becomes a color change to a copy of the thread).
 */
export function preparePec(plan: StitchPlan): PreparedPec {
  const enc = encodePlan(plan, PEC_OPTIONS);
  const records = enc.records.map((r) => ({ ...r }));
  const threads = paddedThreads(records, enc.threads);
  let threadIndex = 0;
  for (const r of records) {
    if (r.cmd === 'color') threadIndex++;
    else if (r.cmd === 'stop') {
      const t = threads[threadIndex];
      if (t === undefined) break; // pyembroidery: IndexError, no colors to duplicate
      threads.splice(threadIndex, 0, t);
      r.cmd = 'color';
      threadIndex++;
    }
  }
  // The PES color codes and PEC palette assume one thread for every block (#3): fail loudly
  // rather than let a broken invariant quietly reuse the last thread.
  if (records.some((r) => r.cmd === 'stitch') && threadIndex + 1 > threads.length) {
    throw new Error(`preparePec: ${threadIndex + 1} color blocks but ${threads.length} threads`);
  }
  return { records, threads };
}

/** EmbPattern.bounds over every record: [minX, minY, maxX, maxY]. */
export function patternBounds(records: readonly StitchRecord[]): Extends {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of records) {
    if (r.x > maxX) maxX = r.x;
    if (r.x < minX) minX = r.x;
    if (r.y > maxY) maxY = r.y;
    if (r.y < minY) minY = r.y;
  }
  return [minX, minY, maxX, maxY];
}

/** PecWriter.write_pec_header: label, icon size and palette index list, padded to 512 bytes. */
function writePecHeader(w: ByteWriter, threads: readonly Thread[], name?: string): PecColorInfo {
  w.ascii(`LA:${sanitizeLabel(name, 16).padEnd(16, ' ')}\r`, 20);
  w.pad(12, 0x20).u8(0xff).u8(0x00);
  w.u8(PEC_ICON_STRIDE).u8(PEC_ICON_HEIGHT);
  const colorIndexList = buildUniquePalette(threads);
  const rgbList = threads.map((t) => t.rgb);
  const count = colorIndexList.length;
  if (count !== 0) {
    // The count - 1 is stored in a byte, and 0xFF means "no colors".
    if (count > MAX_COLORS) throw new TooManyColorsError(count, MAX_COLORS, 'PES/PEC');
    w.pad(12, 0x20);
    colorIndexList.unshift(count - 1);
    w.raw(colorIndexList);
  } else {
    w.raw([0x20, 0x20, 0x20, 0x20, 0x64, 0x20, 0x00, 0x20, 0x00, 0x20, 0x20, 0x20, 0xff]);
  }
  w.pad(463 - count, 0x20);
  return { colorIndexList, rgbList };
}

/** PecWriter.write_value: 7-bit short form, or 12-bit long form with jump/trim flags. */
function writeValue(w: ByteWriter, value: number, long = false, flag = 0): void {
  if (!long && value > -64 && value < 63) {
    w.u8(value & MASK_07_BIT);
    return;
  }
  const v = (value & 0x0fff) | 0x8000 | (flag << 8);
  w.u8(v >> 8).u8(v);
}

function checkMove(dx: number, dy: number): void {
  if (Math.abs(dx) > 2047 || Math.abs(dy) > 2047) {
    throw new RangeError(`PEC move (${dx}, ${dy}) exceeds 2047 units`);
  }
}

/** PecWriter.pec_encode. Trims are implied: every jump after the first record carries TRIM_CODE. */
function pecEncode(w: ByteWriter, records: readonly StitchRecord[]): void {
  let colorTwo = true;
  let jumping = true;
  let init = true;
  let xx = 0;
  let yy = 0;
  for (const r of records) {
    const dx = r.x - xx;
    const dy = r.y - yy;
    xx += dx;
    yy += dy;
    switch (r.cmd) {
      case 'stitch':
        checkMove(dx, dy);
        if (jumping) {
          if (dx !== 0 && dy !== 0) {
            writeValue(w, 0);
            writeValue(w, 0);
          }
          jumping = false;
        }
        writeValue(w, dx);
        writeValue(w, dy);
        break;
      case 'jump': {
        checkMove(dx, dy);
        jumping = true;
        const flag = init ? JUMP_CODE : TRIM_CODE;
        writeValue(w, dx, true, flag);
        writeValue(w, dy, true, flag);
        break;
      }
      case 'color':
        if (jumping) {
          writeValue(w, 0);
          writeValue(w, 0);
          jumping = false;
        }
        w.u8(0xfe)
          .u8(0xb0)
          .u8(colorTwo ? 0x02 : 0x01);
        colorTwo = !colorTwo;
        break;
      case 'stop': // already turned into duplicate colors by preparePec
      case 'trim':
        break;
      case 'end':
        w.u8(0xff);
        return;
    }
    init = false;
  }
}

/** PecWriter.write_pec_block: the stitch block with its length, size and fixed icon fields. */
function writePecBlock(w: ByteWriter, records: readonly StitchRecord[], ext: Extends): void {
  const start = w.length;
  w.u8(0x00).u8(0x00).u24le(0); // length placeholder
  w.u8(0x31).u8(0xff).u8(0xf0);
  w.u16le(Math.round(ext[2] - ext[0]));
  w.u16le(Math.round(ext[3] - ext[1]));
  w.u16le(0x1e0).u16le(0x1b0);
  pecEncode(w, records);
  w.patchLE(start + 2, w.length - start, 3);
}

/** PecWriter.write_pec_graphics: an overview icon of every stitch, then one icon per color block. */
function writePecGraphics(w: ByteWriter, records: readonly StitchRecord[], ext: Extends): void {
  // EmbPattern.get_as_stitchblock: runs of stitches, all drawn onto one icon with a 4 px buffer.
  const overview = getBlank();
  let run: StitchRecord[] = [];
  for (const r of records) {
    if (r.cmd === 'stitch') run.push(r);
    else if (run.length > 0) {
      drawScaled(ext, run, overview, PEC_ICON_STRIDE, 4);
      run = [];
    }
  }
  if (run.length > 0) drawScaled(ext, run, overview, PEC_ICON_STRIDE, 4);
  w.raw(overview);

  // EmbPattern.get_as_colorblocks: each block ends with its color change; the rest is the last.
  const blocks: StitchRecord[][] = [];
  let start = 0;
  records.forEach((r, i) => {
    if (r.cmd === 'color') {
      blocks.push(records.slice(start, i + 1));
      start = i + 1;
    }
  });
  if (start !== records.length) blocks.push(records.slice(start));
  for (const block of blocks) {
    const icon = getBlank();
    drawScaled(
      ext,
      block.filter((r) => r.cmd === 'stitch'),
      icon,
      PEC_ICON_STRIDE,
    );
    w.raw(icon);
  }
}

/** PecWriter.write_pec: header, stitch block and thumbnails for already prepared records. */
export function writePecSection(
  w: ByteWriter,
  { records, threads }: PreparedPec,
  name?: string,
): PecColorInfo {
  const ext = patternBounds(records);
  const info = writePecHeader(w, threads, name);
  writePecBlock(w, records, ext);
  writePecGraphics(w, records, ext);
  return info;
}

/** Writes a standalone PEC file (#PEC0001), as PecWriter.write. Colors are PEC palette indices. */
export function writePEC(plan: StitchPlan): Uint8Array {
  const w = new ByteWriter();
  w.ascii('#PEC0001', 8);
  writePecSection(w, preparePec(plan), plan.name);
  return w.bytes();
}

const paletteThread = (index: number): Thread => {
  const t = PEC_THREADS[index];
  if (!t) return { rgb: [0, 0, 0], name: 'Unknown', brand: 'Brother', catalog: '0' };
  return { rgb: [...t.rgb], name: t.name, brand: 'Brother', catalog: t.catalog };
};

/** PecReader.map_pec_colors: PES threads 1:1, PES threads allocated by palette index, or the palette. */
function mapPecColors(colorBytes: readonly number[], chart: readonly Thread[]): Thread[] {
  if (chart.length === 0) return colorBytes.map((b) => paletteThread(b % PEC_THREADS.length));
  if (chart.length >= colorBytes.length) return [...chart];
  // process_pec_table: how PEC allocates predefined threads to blocks.
  const queue = [...chart];
  const map = new Map<number, Thread>();
  return colorBytes.map((b) => {
    const index = b % PEC_THREADS.length;
    let t = map.get(index);
    if (t === undefined) {
      t = queue.shift() ?? paletteThread(index);
      map.set(index, t);
    }
    return t;
  });
}

const signed12 = (b: number): number => {
  const v = b & 0xfff;
  return v > 0x7ff ? v - 0x1000 : v;
};
const signed7 = (b: number): number => (b > 63 ? b - 128 : b);

/** PecReader.read_pec_stitches, stopping at the end of the stitch block as well as at FF 00. */
function readPecStitches(r: ByteReader, blockEnd: number): StitchRecord[] {
  const records: StitchRecord[] = [];
  let x = 0;
  let y = 0;
  const add = (cmd: StitchRecord['cmd'], dx = 0, dy = 0): void => {
    x += dx;
    y += dy;
    records.push({ x, y, cmd });
  };
  const next = (): number | null => (r.remaining > 0 ? r.u8() : null);
  for (;;) {
    if (r.position >= blockEnd) break;
    const val1 = next();
    if (val1 === null) break;
    if (val1 === 0xff && r.position >= blockEnd) break; // the end marker is the block's last byte
    let val2 = next();
    if (val2 === null || (val1 === 0xff && val2 === 0x00)) break;
    if (val1 === 0xfe && val2 === 0xb0) {
      if (next() === null) break;
      add('color');
      continue;
    }
    let jump = false;
    let trim = false;
    let dx: number;
    let dy: number;
    if ((val1 & FLAG_LONG) !== 0) {
      if ((val1 & TRIM_CODE) !== 0) trim = true;
      if ((val1 & JUMP_CODE) !== 0) jump = true;
      dx = signed12((val1 << 8) | val2);
      val2 = next();
      if (val2 === null) break;
    } else {
      dx = signed7(val1);
    }
    if ((val2 & FLAG_LONG) !== 0) {
      if ((val2 & TRIM_CODE) !== 0) trim = true;
      if ((val2 & JUMP_CODE) !== 0) jump = true;
      const val3 = next();
      if (val3 === null) break;
      dy = signed12((val2 << 8) | val3);
    } else {
      dy = signed7(val2);
    }
    if (jump) add('jump', dx, dy);
    else if (trim) {
      add('trim');
      add('jump', dx, dy);
    } else add('stitch', dx, dy);
  }
  add('end');
  return records;
}

/**
 * PecReader.read_pec from offset `start` (the "LA:" label). `chart` holds the PES threads, if any.
 * The thumbnails are skipped. Unlike pyembroidery, a color byte of 0xFF means no colors (its own
 * comment says so; it reads 256), and duplicate colors are kept as color changes rather than being
 * turned into stops (interpolate_duplicate_color_as_stop), so every block keeps its thread.
 */
export function readPecSection(
  bytes: Uint8Array,
  start: number,
  chart: readonly Thread[],
): { records: StitchRecord[]; threads: Thread[]; label: string | undefined } {
  if (start < 0 || start + PEC_HEADER_SIZE + 16 > bytes.length) {
    throw new CorruptFileError('not a PES/PEC file: the PEC block is truncated');
  }
  if (bytes[start] !== 0x4c || bytes[start + 1] !== 0x41 || bytes[start + 2] !== 0x3a) {
    throw new CorruptFileError('not a PES/PEC file: the PEC block does not start with LA:');
  }
  const r = new ByteReader(bytes);
  r.seek(start + 3);
  const label = labelName(r.ascii(16));
  r.seek(start + 48);
  const colorChanges = r.u8();
  const colorBytes = colorChanges === 0xff ? [] : Array.from(r.bytes(colorChanges + 1));
  const threads = mapPecColors(colorBytes, chart);
  r.seek(start + PEC_HEADER_SIZE + 2);
  const blockEnd = start + PEC_HEADER_SIZE + r.u24le();
  r.skip(0x0b);
  const records = readPecStitches(r, Math.min(blockEnd, bytes.length));
  return { records, threads, label };
}

/** Reads a standalone PEC file (#PEC0001). Threads are the nearest Brother palette colors. */
export function readPEC(bytes: Uint8Array): StitchPlan {
  if (bytes.length < 8 || String.fromCharCode(...bytes.slice(0, 8)) !== '#PEC0001') {
    throw new CorruptFileError('not a PEC file (missing #PEC0001)');
  }
  const { records, threads, label } = readPecSection(bytes, 8, []);
  const plan: StitchPlan = { records, threads };
  if (label !== undefined) plan.name = label;
  return plan;
}
