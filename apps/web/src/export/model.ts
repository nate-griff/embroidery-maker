// Ported from legacy/Embroidery-Maker.html drawPlan and $('saveExp').onclick (L4633-4678) (the original MVP, GPL-3.0-or-later)
// What the export screen shows and saves for a finished plan, as plain data for ExportModal.
import {
  TooManyColorsError,
  writeEmbroidery,
  type FormatId,
  type PlanResult,
  type RGB,
} from '@em/engine';
import { colorName } from '../components/colorName';
import { inch } from '../components/format';
import { safeName } from '../doc/download';
import { hoopById, hoopName, type LocalDesignDoc } from '../doc/model';
import { totalYards, yards } from '../plan/summary';
import { appliqueStep, trimsNote, warningText, wordingContext } from '../plan/wording';
import { strings } from '../strings';

/** The file types in the order the File type list offers them. */
export const FORMAT_ORDER: FormatId[] = ['exp', 'pes', 'jef', 'vp3', 'xxx', 'dst'];

export const isFormatId = (v: unknown): v is FormatId => FORMAT_ORDER.includes(v as FormatId);

/** A plan that a file type can't hold. */
export class ExportError extends Error {
  override name = 'ExportError';
  constructor(
    readonly code: 'too-many-colors',
    readonly count: number,
    readonly limit: number,
    options?: { cause?: unknown },
  ) {
    super(`too many colors (${count}); the limit is ${limit}`, options);
  }
}

/** The plan as a file of type `fmt`, named after the design. Throws ExportError for too many colours. */
export function exportFile(
  fmt: FormatId,
  result: PlanResult,
  name: string,
): { bytes: Uint8Array; fileName: string } {
  let bytes: Uint8Array;
  try {
    bytes = writeEmbroidery(fmt, { ...result.plan, name });
  } catch (e) {
    if (e instanceof TooManyColorsError) {
      throw new ExportError('too-many-colors', e.count, e.limit, { cause: e });
    }
    throw e;
  }
  return { bytes, fileName: `${safeName(name)}.${fmt}` };
}

export interface ThreadRow {
  n: number;
  rgb: RGB;
  name: string;
  yards: number;
  stitches: number;
  /** What to do at the machine after this thread's appliqué stops, in order. */
  steps: string[];
}

/** One row per colour block (L4653), each appliqué stop's step on the block it falls in. */
export function threadRows(result: PlanResult): ThreadRow[] {
  const { plan, stats, stops } = result;
  const rows: ThreadRow[] = plan.threads.map((t, i) => ({
    n: i + 1,
    rgb: t.rgb,
    name: colorName(t.rgb),
    yards: yards(stats.threads[i]?.lengthMM ?? 0),
    stitches: stats.threads[i]?.stitches ?? 0,
    steps: [],
  }));
  // the block each record is in: 'color' records sit between blocks
  const blockAt: number[] = [];
  let block = 0;
  for (const r of plan.records) {
    if (r.cmd === 'color') block++;
    blockAt.push(block);
  }
  for (const s of [...stops].sort((a, b) => a.afterRecord - b.afterRecord)) {
    const row = rows[blockAt[s.afterRecord] ?? -1];
    if (row) row.steps.push(appliqueStep(s.kind, row.name));
  }
  return rows;
}

/** Legacy: stitches per square inch from here on need a heavier stabilizer. */
const DENSE_PER_SQ_IN = 1300;

export interface StatsRow {
  label: string;
  value: string;
  bad?: boolean;
}

/** The stats list (L4645-4651): time, size, hoop, stitches, thread, stabilizer and safety check. */
export function statsRows(result: PlanResult, doc: LocalDesignDoc): StatsRow[] {
  const { stats } = result;
  const t = strings.exp.stats;
  const b = stats.boundsMM;
  const wMM = b ? b[2] - b[0] : 0;
  const hMM = b ? b[3] - b[1] : 0;
  const hp = hoopById(doc.hoop);
  const top = totalYards(stats);
  const areaIn = Math.max(0.5, (wMM / 25.4) * (hMM / 25.4));
  const stab =
    strings.stabilizer[doc.fabric] +
    (stats.stitches / areaIn >= DENSE_PER_SQ_IN ? strings.exp.heavier : '');
  const sf = stats.safety;
  const cleaned = sf.removed ? t.cleaned(sf.removed) : '';
  return [
    { label: t.time, value: t.minutes(stats.minutes) },
    { label: t.size, value: t.inches(inch(wMM), inch(hMM)) },
    { label: t.hoop, value: t.hoopValue(hoopName(hp.id), inch(hp.w), inch(hp.h)) },
    { label: t.stitches, value: stats.stitches.toLocaleString('en-US') },
    { label: t.thread, value: t.threadValue(top, Math.max(1, Math.ceil(top / 3))) },
    { label: t.stabilizer, value: stab },
    sf.hot
      ? { label: t.safety, value: t.denseSpots(sf.hot) + cleaned, bad: true }
      : { label: t.safety, value: t.noProblems + cleaned },
  ];
}

/** The warnings box: each warning's sentence once (some repeat per letter part), then the trims note. */
export function exportNotes(result: PlanResult, doc: LocalDesignDoc): string[] {
  const ctx = wordingContext(doc);
  const notes = new Set<string>();
  for (const w of result.warnings) {
    const text = warningText(w, ctx);
    if (text !== null) notes.add(text);
  }
  const trims = trimsNote(result.stats.trims);
  if (trims !== null) notes.add(trims);
  return [...notes];
}
