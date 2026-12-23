// Ported from pyembroidery 1.5.1 PesWriter.py (version 6) and PesReader.py (MIT)
import type { StitchPlan, StitchRecord, Thread } from '../plan/types';
import { CorruptFileError } from '../errors';
import { sanitizeAscii } from './label';
import { ByteReader, ByteWriter } from './bytes';
import {
  patternBounds,
  preparePec,
  readPecSection,
  writePecSection,
  type PecColorInfo,
  type PreparedPec,
} from './pec';
import type { Extends } from './pecGraphics';

const PES_VERSION_6_SIGNATURE = '#PES0060';
const EMB_ONE = 'CEmbOne';
const EMB_SEG = 'CSewSeg';

/**
 * PesWriter.write_pes_string_8: a length byte (0 = none) and up to 255 characters. The text goes
 * through sanitizeAscii (transliterated, printable ASCII, trimmed), so the length byte is also the
 * byte count (pyembroidery writes UTF-8 with a character count).
 */
function writeString8(w: ByteWriter, s: string | undefined): void {
  const clean = sanitizeAscii(s, 255);
  w.u8(clean.length).ascii(clean, clean.length);
}

function writeString16(w: ByteWriter, s: string): void {
  w.u16le(s.length).ascii(s, s.length);
}

/** PesWriter.write_pes_thread: catalog, RGB, custom-color type 0xA, description, brand, chart. */
function writeThread(w: ByteWriter, t: Thread): void {
  writeString8(w, t.catalog);
  w.u8(t.rgb[0]).u8(t.rgb[1]).u8(t.rgb[2]);
  w.u8(0);
  w.u32le(0xa);
  writeString8(w, t.name);
  writeString8(w, t.brand);
  writeString8(w, undefined); // chart
}

/** PesWriter.write_pes_header_v6. */
function writeHeaderV6(
  w: ByteWriter,
  name: string | undefined,
  threads: readonly Thread[],
  distinctBlockObjects: number,
): void {
  w.u16le(0x01); // 0 = 100x100, 130x180 hoop
  w.ascii('02', 2);
  writeString8(w, name);
  for (let i = 0; i < 4; i++) writeString8(w, undefined); // category, author, keywords, comments
  // OptimizeHoopChange, custom page, hoop w/h, use existing area, design w/h, page section w/h,
  // p6, background, foreground, grid, axes, snap, grid interval, p9, optimize entry/exit.
  for (const v of [
    0, 0, 0x64, 0x64, 0, 0xc8, 0xc8, 0x64, 0x64, 0x64, 0x07, 0x13, 1, 1, 0, 100, 1, 0,
  ])
    w.u16le(v);
  w.u8(0); // fromImageStringLength
  for (const f of [1, 0, 0, 1, 0, 0]) w.f32le(f);
  w.u16le(0).u16le(0).u16le(0); // programmable fills, motifs, feather patterns
  w.u16le(threads.length);
  for (const t of threads) writeThread(w, t);
  w.u16le(distinctBlockObjects);
}

/** PesWriter.write_pes_sewsegheader; returns the offset of the section count to patch. */
function writeSewSegHeader(w: ByteWriter, width: number, height: number): number {
  const hoopHeight = 1800;
  const hoopWidth = 1300;
  w.pad(16); // two zero rectangles
  let transX = 0;
  let transY = 0;
  transX += 350;
  transY += 100 + height;
  transX += hoopWidth / 2;
  transY += hoopHeight / 2;
  transX += -width / 2;
  transY += -height / 2;
  for (const f of [1, 0, 0, 1, transX, transY]) w.f32le(f);
  w.u16le(1).u16le(0).u16le(0);
  w.u16le(Math.trunc(width)).u16le(Math.trunc(height));
  w.pad(8);
  const at = w.length;
  w.u16le(0);
  return at;
}

/** EmbPattern.get_as_command_blocks: runs of records with the same command. */
function commandBlocks(records: readonly StitchRecord[]): StitchRecord[][] {
  const out: StitchRecord[][] = [];
  let start = 0;
  for (let i = 1; i < records.length; i++) {
    if (records[i]!.cmd !== records[i - 1]!.cmd) {
      out.push(records.slice(start, i));
      start = i;
    }
  }
  out.push(records.slice(start));
  return out;
}

interface Segment {
  points: [number, number][];
  colorCode: number;
  flag: number;
}

/**
 * PesWriter.get_as_segments_blocks: stitch runs (flag 0) and jumps (flag 1, from the last stitch
 * to the jump's end), relative to (adjustX, adjustY).
 *
 * Deviation: pyembroidery's color code is the index of the nearest thread in the PES thread list
 * (later index on ties), so consecutive blocks of identical color share one code and merge into a
 * single color in PE-Design. After preparePec the thread list is 1:1 with the blocks, so this port
 * uses the block's own thread index; preparePec checks there is a thread for every block of a plan
 * that sews. It is clamped to 0..threads.length - 1 only for a plan with no stitch (0 when there
 * are no threads, e.g. a jump-only plan) and is never negative.
 */
function segmentBlocks(
  { records, threads }: PreparedPec,
  adjustX: number,
  adjustY: number,
): Segment[] {
  const codeFor = (block: number): number => Math.max(0, Math.min(block, threads.length - 1));
  let colorIndex = 0;
  let colorCode = codeFor(colorIndex++);
  let stitchedX = 0;
  let stitchedY = 0;
  const out: Segment[] = [];
  for (const block of commandBlocks(records)) {
    const cmd = block[0]?.cmd;
    if (cmd === 'jump') {
      const last = block[block.length - 1]!;
      out.push({
        points: [
          [stitchedX - adjustX, stitchedY - adjustY],
          [last.x - adjustX, last.y - adjustY],
        ],
        colorCode,
        flag: 1,
      });
    } else if (cmd === 'color') {
      colorCode = codeFor(colorIndex++);
    } else if (cmd === 'stitch') {
      const points: [number, number][] = [];
      for (const s of block) {
        stitchedX = s.x;
        stitchedY = s.y;
        points.push([stitchedX - adjustX, stitchedY - adjustY]);
      }
      out.push({ points, colorCode, flag: 0 });
    }
  }
  return out;
}

/** PesWriter.write_pes_blocks (with write_pes_embsewseg_segments); returns the color log. */
function writeBlocks(w: ByteWriter, prep: PreparedPec, ext: Extends): number[][] {
  const [minX, minY, maxX, maxY] = ext;
  const cx = (maxX + minX) / 2;
  const cy = (maxY + minY) / 2;
  const left = minX - cx;
  const top = minY - cy;
  const right = maxX - cx;
  const bottom = maxY - cy;

  writeString16(w, EMB_ONE);
  const sectionsAt = writeSewSegHeader(w, right - left, bottom - top);
  w.u16le(0xffff).u16le(0x0000); // FFFF0000 means more blocks exist
  writeString16(w, EMB_SEG);

  let section = 0;
  const colorLog: number[][] = [];
  let previousColorCode = -1;
  let flag = -1;
  for (const seg of segmentBlocks(prep, left + cx, bottom + cy)) {
    if (flag !== -1) w.u16le(0x8003); // section end
    flag = seg.flag;
    if (previousColorCode !== seg.colorCode) {
      colorLog.push([section, seg.colorCode]);
      previousColorCode = seg.colorCode;
    }
    w.u16le(flag).u16le(seg.colorCode).u16le(seg.points.length);
    for (const [x, y] of seg.points) w.i16le(Math.trunc(x)).i16le(Math.trunc(y));
    section++;
  }
  w.u16le(colorLog.length);
  for (const [s, c] of colorLog) w.u16le(s!).u16le(c!);
  w.patchLE(sectionsAt, section, 2);
  w.u16le(0x0000).u16le(0x0000); // 00000000 means no more blocks
  return colorLog;
}

/** PesWriter.write_pes_addendum: the PEC color list again, padding, then the RGBs (24-bit LE). */
function writeAddendum(w: ByteWriter, { colorIndexList, rgbList }: PecColorInfo): void {
  w.raw(colorIndexList);
  w.pad(128 - colorIndexList.length, 0x20);
  for (let i = 0; i < rgbList.length; i++) w.pad(0x90);
  for (const [r, g, b] of rgbList) w.u8(b).u8(g).u8(r);
}

/**
 * Writes PES version 6 with its PEC block, as pyembroidery's PesWriter with {"version": 6}: the PES
 * section stores each thread's RGB, the PEC block (which Brother machines sew from) stores the
 * nearest unique Brother palette index, stitches and 48x38 thumbnails.
 */
export function writePES(plan: StitchPlan): Uint8Array {
  const prep = preparePec(plan);
  const ext = patternBounds(prep.records);
  const w = new ByteWriter();
  w.ascii(PES_VERSION_6_SIGNATURE, 8);
  const pecAt = w.length;
  w.u32le(0); // PEC block offset placeholder
  if (prep.records.length === 0) {
    writeHeaderV6(w, plan.name, prep.threads, 0);
    w.u16le(0x0000).u16le(0x0000);
  } else {
    writeHeaderV6(w, plan.name, prep.threads, 1);
    w.u16le(0xffff).u16le(0x0000);
    const log = writeBlocks(w, prep, ext);
    // In version 6 there is some node, tree, order thing.
    w.u32le(0).u32le(0);
    for (let i = 0; i < log.length; i++) w.u32le(i).u32le(0);
  }
  w.patchLE(pecAt, w.length, 4);
  const info = writePecSection(w, prep, plan.name);
  writeAddendum(w, info);
  w.u16le(0x0000); // found in version 6, not 5 or 4
  return w.bytes();
}

/** PesReader header layouts: bytes skipped before the image name, after it, and the hoop name. */
const HEADER_LAYOUTS: Record<string, { hoop?: number; image: number; after: number } | 'meta'> = {
  '#PES0040': 'meta',
  '#PES0050': { image: 24, after: 24 },
  '#PES0055': { image: 24, after: 24 },
  '#PES0056': { image: 24, after: 24 },
  '#PES0060': { image: 36, after: 24 },
  '#PES0070': { image: 36, after: 24 },
  '#PES0080': { image: 38, after: 26 },
  '#PES0090': { hoop: 14, image: 30, after: 34 },
  '#PES0100': { hoop: 14, image: 38, after: 34 },
};

function readString8(r: ByteReader): string | undefined {
  const n = r.u8();
  return n === 0 ? undefined : r.ascii(n);
}

/** PesReader.read_pes_header_version_*: the design name and, from version 5 on, the threads. */
function readHeader(r: ByteReader, signature: string): { name?: string; threads: Thread[] } {
  const layout = HEADER_LAYOUTS[signature];
  const threads: Thread[] = [];
  if (layout === undefined) return { threads };
  r.skip(4);
  const name = readString8(r);
  for (let i = 0; i < 4; i++) readString8(r); // category, author, keywords, comments
  const out = (): { name?: string; threads: Thread[] } =>
    name === undefined || name === '' ? { threads } : { name, threads };
  if (layout === 'meta') return out();
  if (layout.hoop !== undefined) {
    r.skip(layout.hoop);
    readString8(r); // hoop name
  }
  r.skip(layout.image);
  readString8(r); // image file
  r.skip(layout.after);
  // Complex headers (fills, motifs, feathers) are not parsed: the threads then come from PEC.
  if (r.u16le() !== 0 || r.u16le() !== 0 || r.u16le() !== 0) return out();
  const count = r.u16le();
  for (let i = 0; i < count; i++) {
    const catalog = readString8(r);
    const rgb = r.u24be();
    r.skip(5);
    const description = readString8(r);
    const brand = readString8(r);
    readString8(r); // chart
    const t: Thread = {
      rgb: [(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff],
      name: description ?? `Color ${i + 1}`,
    };
    if (brand !== undefined) t.brand = brand;
    if (catalog !== undefined) t.catalog = catalog;
    threads.push(t);
  }
  return out();
}

/**
 * Reads PES (any version pyembroidery knows) or a bare #PEC0001 file. Stitches come from the PEC
 * block; threads come from the PES thread list when it has one (v5+), else the Brother palette.
 * Positions are absolute (0.1 mm, y down). Every jump after the first carries PEC's trim flag, so
 * it reads back as a trim followed by a jump.
 */
export function readPES(bytes: Uint8Array): StitchPlan {
  if (bytes.length < 12) throw new CorruptFileError('not a PES file (too short)');
  const r = new ByteReader(bytes);
  const signature = r.ascii(8);
  let pecAt = 8;
  let header: { name?: string; threads: Thread[] } = { threads: [] };
  if (signature !== '#PEC0001') {
    if (!signature.startsWith('#PES')) {
      throw new CorruptFileError('not a PES file (missing #PES or #PEC)');
    }
    pecAt = r.u32le();
    header = readHeader(r, signature);
  }
  const { records, threads, label } = readPecSection(bytes, pecAt, header.threads);
  const plan: StitchPlan = { records, threads };
  const name = header.name ?? label;
  if (name !== undefined) plan.name = name;
  return plan;
}
