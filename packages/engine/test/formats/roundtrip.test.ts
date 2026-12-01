// Oracle round-trip matrix: every fixture x every format against pyembroidery 1.5.1.
//
// Two directions per format:
//   ours -> pyembroidery:  oracleRead(writeEmbroidery(fmt, fixture))
//   pyembroidery -> ours:  readEmbroidery(oracleWrite(fixture))
//
// The primary reference for trims and thread colors is "B": pyembroidery reading its own bytes of
// the same fixture. That makes the ruled deviations below explicit differences from B rather than
// loose tolerances. Stitch count, positions (within 1 unit), color-change count and bounds are
// always compared with the fixture itself.
//
// NORMALIZATIONS (every one is per format or per fixture; nothing is loosened globally):
//  N1  Final trim. The encoder always adds a trim before END; pyembroidery adds none (it only
//      writes the trim the plan holds). What pyembroidery then reads back differs by format:
//        exp, dst   keep the trim            -> +1 unless the fixture already ends with a trim
//        vp3        keeps it, and pyembroidery's VP3 writer also always adds one itself -> +0
//                   (pyembroidery's reader reports it; readVP3 drops it, see N2)
//        jef        drops any trim before END, explicit or not (`writeJEF`)
//        xxx        keeps only an explicit final trim (`withoutImplicitEndTrim`)
//        pes        no trim command; a trim is a flag on the next jump, so a final trim vanishes
//  N2  readVP3 drops END's trailing trim; pyembroidery's reader reports it. In the
//      pyembroidery -> ours direction the VP3 trim count is B's minus that final trim.
//  N3  Empty color blocks. The encoder drops them with their threads, so for edge-commands
//      (leading color = empty block 0) pyembroidery is given the fixture with the empty blocks
//      already removed (`withoutEmptyBlocks`). Otherwise it keeps a placeholder thread and shifts
//      the rest. Color-change counts are compared with the non-empty block count - 1.
//  N4  PES same-color-twice. PES stores each block's thread index, so pyembroidery (which merges
//      the repeated color) reports a STOP where we write a color change. Ours -> pyembroidery:
//      0 colors + 1 stop on both sides. pyembroidery -> ours: readPES keeps duplicate colors as
//      color changes, so we expect 1 color change and 2 threads.
//  N5  DST/EXP trims are compared as pyembroidery decodes them (a run of jumps is a trim), via B,
//      together with the +1 final trim of N1.
//  N6  Bounds are taken over stitch records. DST/EXP/JEF/XXX start at the origin, so the
//      pyembroidery reader's own bounds include the jumps travelling there. PES and VP3 start at
//      the first stitch, so their full pyembroidery bounds are also checked against the fixture.
//  N7  pyembroidery 1.5.1's writer raises on some patterns with no stitch: JEF on empty and
//      jump-only (IndexError), PES on jump-only (TypeError in its PEC encoder). Those cells have no
//      B: the pyembroidery -> ours direction asserts that pyembroidery's writer does throw, and
//      ours -> pyembroidery is still checked against the fixture (writes, reads, pyembroidery
//      opens it).
//  N8  JEF trims need `{ trims: true }` both when pyembroidery writes and when it reads.
//  N10 pyembroidery's own VP3 writer drifts up to 2.5 units from the fixture on legacy-sample (its
//      deltas are rounded per stitch). So in the pyembroidery -> ours direction positions must
//      equal pyembroidery's reading of the same bytes exactly (all cells), and are compared with
//      the fixture within 1 unit, except vp3/legacy-sample, which gets 3 for that drift.
//  N9  Thread colors are not compared for `empty` and `jump-only` (placeholder colors differ:
//      pyembroidery reads 256 PES threads or a random VP3 color from a file with no stitches).
//  N11 Header extents (DST, JEF, XXX; Review Focus 2) are compared with the bounds pyembroidery
//      reads from our file and must cover the fixture's stitches. DST trims jitter by 2 units and
//      pyembroidery's reader removes them, so DST gets 2 units, JEF 1 (half sizes are rounded),
//      XXX 0. EXP has no header; PES and VP3 header bytes are compared with pyembroidery's in
//      pes.test.ts and vp3.test.ts.
import { expect, describe, it } from 'vitest';
import {
  FORMATS,
  countCommands,
  readEmbroidery,
  writeEmbroidery,
  type Command,
  type FormatId,
  type StitchPlan,
  type StitchRecord,
} from '../../src/index';
import { describeOracle, oracleRead, oracleWrite, type OracleResult } from '../oracle';
import { buildFixture, FIXTURE_NAMES, UNSEWN, type FixtureName } from './fixtures';
import { expectHeaderExtents, HEADER_FORMATS } from './headers';

const FORMAT_IDS = Object.keys(FORMATS) as FormatId[];
const settingsFor = (fmt: FormatId): Record<string, unknown> | undefined =>
  fmt === 'jef' ? { trims: true } : undefined;

interface View {
  stitches: [number, number][];
  stitchBounds: [number, number, number, number] | null;
  counts: Record<Command, number>;
  threads: string[];
  endsWithTrim: boolean;
}

const hex = (rgb: number[]): string =>
  '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');

function viewOf(records: StitchRecord[], threads: string[]): View {
  const stitches = records
    .filter((r) => r.cmd === 'stitch')
    .map((r): [number, number] => [r.x, r.y]);
  const xs = stitches.map((s) => s[0]);
  const ys = stitches.map((s) => s[1]);
  const body = records.filter((r) => r.cmd !== 'end');
  return {
    stitches,
    stitchBounds: stitches.length
      ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
      : null,
    counts: countCommands({ records, threads: [] }),
    threads,
    endsWithTrim: body[body.length - 1]?.cmd === 'trim',
  };
}
const viewOfPlan = (p: StitchPlan): View =>
  viewOf(
    p.records,
    p.threads.map((t) => hex(t.rgb)),
  );
const viewOfOracle = (o: OracleResult): View =>
  viewOf(
    o.records.map(([x, y, cmd]) => ({ x, y, cmd })),
    o.threads,
  );

/** Blocks that hold at least one stitch: what a writer keeps. */
function sewnBlocks(p: StitchPlan): number {
  const sewn: boolean[] = [false];
  for (const r of p.records) {
    if (r.cmd === 'color') sewn.push(false);
    else if (r.cmd === 'stitch') sewn[sewn.length - 1] = true;
  }
  return sewn.filter(Boolean).length;
}

/** N3: the plan with empty color blocks (and their threads) removed. Unchanged if none are empty. */
function withoutEmptyBlocks(plan: StitchPlan): StitchPlan {
  const end = plan.records.filter((r) => r.cmd === 'end');
  const blocks: StitchRecord[][] = [[]];
  for (const r of plan.records) {
    if (r.cmd === 'end') continue;
    if (r.cmd === 'color') blocks.push([]);
    else blocks[blocks.length - 1]!.push(r);
  }
  const keep = blocks.map((b) => b.some((r) => r.cmd === 'stitch'));
  if (keep.every(Boolean) || !keep.some(Boolean)) return plan;
  const records: StitchRecord[] = [];
  const threads = plan.threads.filter((_, i) => keep[i]);
  blocks.forEach((b, i) => {
    if (!keep[i]) return;
    if (records.length) {
      const at = records[records.length - 1]!;
      records.push({ x: at.x, y: at.y, cmd: 'color' });
    }
    records.push(...b);
  });
  return { ...plan, records: [...records, ...end], threads };
}

/** Trims between two stitches (runs count once, color changes are transparent). */
function interiorTrims(p: StitchPlan): number {
  let seen = false;
  let pending = false;
  let n = 0;
  for (const r of p.records) {
    if (r.cmd === 'stitch') {
      if (pending) n++;
      pending = false;
      seen = true;
    } else if (r.cmd === 'trim' && seen) pending = true;
  }
  return n;
}

/** N1: trims we write minus trims pyembroidery writes, as pyembroidery reads them back. */
function finalTrimDelta(fmt: FormatId, fixtureView: View): number {
  if (fixtureView.counts.stitch === 0) return 0;
  const explicit = fixtureView.endsWithTrim ? 1 : 0;
  switch (fmt) {
    case 'exp':
    case 'dst':
      return 1 - explicit;
    case 'vp3':
      return 0; // pyembroidery's writer always ends with a trim as well
    case 'jef':
      return -explicit;
    case 'xxx':
    case 'pes':
      return 0;
  }
}

interface Reference {
  fixture: StitchPlan;
  fv: View;
  /** The fixture as handed to pyembroidery (N3). */
  input: StitchPlan;
  /** pyembroidery's own bytes for the fixture, null when it cannot write them (N7). */
  bytes: Uint8Array | null;
  b: View | null;
}
/** N7: cells where pyembroidery 1.5.1's own writer raises. */
const PYEMBROIDERY_CANNOT_WRITE = new Set(['jef/empty', 'jef/jump-only', 'pes/jump-only']);

const references = new Map<string, Reference>();
function reference(fmt: FormatId, name: FixtureName): Reference {
  const key = `${fmt}/${name}`;
  let ref = references.get(key);
  if (!ref) {
    const fixture = buildFixture(name);
    const input = withoutEmptyBlocks(fixture);
    const ext = FORMATS[fmt].ext;
    const bytes = PYEMBROIDERY_CANNOT_WRITE.has(key)
      ? null
      : oracleWrite(input, ext, settingsFor(fmt));
    ref = {
      fixture,
      fv: viewOfPlan(fixture),
      input,
      bytes,
      b: bytes && viewOfOracle(oracleRead(bytes, ext, settingsFor(fmt))),
    };
    references.set(key, ref);
  }
  return ref;
}

/** Stitch positions agree within `tol` units; reports the worst offender. */
function expectPositions(actual: View, expected: View, tol = 1): void {
  expect(actual.stitches).toHaveLength(expected.stitches.length);
  let worst = 0;
  let at = -1;
  actual.stitches.forEach(([x, y], i) => {
    const d = Math.max(
      Math.abs(x - expected.stitches[i]![0]),
      Math.abs(y - expected.stitches[i]![1]),
    );
    if (d > worst) {
      worst = d;
      at = i;
    }
  });
  expect(
    worst,
    `stitch ${at}: ${actual.stitches[at]} vs ${expected.stitches[at]}`,
  ).toBeLessThanOrEqual(tol);
}

function expectBounds(
  actual: [number, number, number, number] | null,
  expected: [number, number, number, number] | null,
  tol = 1,
): void {
  expect(actual === null).toBe(expected === null);
  if (actual && expected) {
    actual.forEach((v, i) =>
      expect(Math.abs(v - expected[i]!), `bounds[${i}]`).toBeLessThanOrEqual(tol),
    );
  }
}

const isPesSameColor = (fmt: FormatId, name: FixtureName): boolean =>
  fmt === 'pes' && name === 'same-color-twice';

describeOracle('oracle round-trip matrix', () => {
  for (const fmt of FORMAT_IDS) {
    const ext = FORMATS[fmt].ext;
    describe(fmt, () => {
      describe('ours -> pyembroidery', () => {
        it.each(FIXTURE_NAMES)('%s', (name) => {
          const ref = reference(fmt, name);
          const bytes = writeEmbroidery(fmt, ref.fixture);
          const oracle = oracleRead(bytes, ext, settingsFor(fmt));
          const a = viewOfOracle(oracle);
          const blocks = sewnBlocks(ref.fixture);

          // Always against the fixture.
          expect(a.counts.stitch).toBe(ref.fv.counts.stitch);
          expectPositions(a, ref.fv);
          expectBounds(a.stitchBounds, ref.fv.stitchBounds);
          if (fmt === 'pes' || fmt === 'vp3') {
            const full = (n: FixtureName): [number, number, number, number] | null => {
              const xs = buildFixture(n).records.filter(
                (r) => r.cmd === 'stitch' || r.cmd === 'jump',
              );
              return xs.length
                ? [
                    Math.min(...xs.map((r) => r.x)),
                    Math.min(...xs.map((r) => r.y)),
                    Math.max(...xs.map((r) => r.x)),
                    Math.max(...xs.map((r) => r.y)),
                  ]
                : null;
            };
            expectBounds(
              ref.fv.stitchBounds ? oracle.bounds : null,
              ref.fv.stitchBounds ? full(name) : null,
            );
          }
          expect(a.counts.color).toBe(isPesSameColor(fmt, name) ? 0 : Math.max(0, blocks - 1));
          expect(a.counts.stop).toBe(isPesSameColor(fmt, name) ? 1 : 0);
          // Every trim between two stitches of the fixture survives (pyembroidery may add more).
          expect(a.counts.trim).toBeGreaterThanOrEqual(interiorTrims(ref.fixture));
          // N11: header extents.
          if (HEADER_FORMATS.includes(fmt)) {
            expectHeaderExtents(
              fmt,
              bytes,
              oracle.records.length > 0 ? oracle.bounds : null,
              ref.fv.stitchBounds,
              fmt === 'dst' ? 2 : fmt === 'jef' ? 1 : 0,
            );
          }

          // And against pyembroidery's own bytes for the same fixture (N7: none for some cells).
          if (!ref.b) {
            expect(PYEMBROIDERY_CANNOT_WRITE.has(`${fmt}/${name}`)).toBe(true);
            return;
          }
          expect(a.counts.trim).toBe(ref.b.counts.trim + finalTrimDelta(fmt, ref.fv));
          expect(a.counts.color).toBe(ref.b.counts.color);
          expect(a.counts.stop).toBe(ref.b.counts.stop);
          if (FORMATS[fmt].storesColors && !UNSEWN.includes(name)) {
            expect(a.threads).toEqual(ref.b.threads);
          }
        });
      });

      describe('pyembroidery -> ours', () => {
        it.each(FIXTURE_NAMES)('%s', (name) => {
          const ref = reference(fmt, name);
          if (!ref.bytes || !ref.b) {
            // N7: pyembroidery cannot write this cell; make sure that is still true.
            expect(PYEMBROIDERY_CANNOT_WRITE.has(`${fmt}/${name}`)).toBe(true);
            expect(() => oracleWrite(ref.input, ext, settingsFor(fmt))).toThrow(
              /IndexError|TypeError/,
            );
            return;
          }
          const c = viewOfPlan(readEmbroidery(`in.${ext}`, ref.bytes));
          const blocks = sewnBlocks(ref.fixture);

          expect(c.counts.stitch).toBe(ref.fv.counts.stitch);
          expectPositions(c, ref.b, 0); // N10: our reader decodes exactly as pyembroidery does
          const tol = fmt === 'vp3' && name === 'legacy-sample' ? 3 : 1;
          expectPositions(c, ref.fv, tol);
          expectBounds(c.stitchBounds, ref.fv.stitchBounds, tol);
          expect(c.counts.color).toBe(Math.max(0, blocks - 1)); // N4: not B's colors for PES
          // N2: readVP3 drops the trim before END.
          const droppedFinal = fmt === 'vp3' && ref.b.endsWithTrim ? 1 : 0;
          expect(c.counts.trim).toBe(ref.b.counts.trim - droppedFinal);
          if (FORMATS[fmt].storesColors && !UNSEWN.includes(name)) {
            const expected = isPesSameColor(fmt, name)
              ? [ref.b.threads[0]!, ref.b.threads[0]!]
              : ref.b.threads;
            expect(c.threads).toEqual(expected);
          }
        });
      });
    });
  }
});
