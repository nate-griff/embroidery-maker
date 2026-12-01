// Format matrix without Python (runs in plain `npm test`): every fixture x every format, our writer
// then our reader. The oracle matrix (roundtrip.test.ts) compares the same cells with pyembroidery
// when ORACLE_PYTHON is set; this one keeps every cell covered when it is not.
//
// Per-format expectations follow the ruled deviations in AGENTS.md ("Deliberate deviations from
// pyembroidery") and the oracle matrix's normalizations:
//   - Stitch count is exact and positions are within 1 unit of the fixture, for every cell.
//   - Color changes = sewn blocks - 1 and threads = sewn blocks (empty blocks are dropped with their
//     thread, N3; PES keeps duplicate colors as color changes, N4). No stops in any fixture.
//   - Thread colors are exact where the file stores RGB (PES, VP3, XXX); JEF stores the nearest
//     palette color, EXP/DST read back gray placeholders.
//   - Trims (N1/N2/N5): EXP writes each trim plus the encoder's final trim, so exactly interior + 1;
//     VP3 and XXX store trims as commands and drop the implicit final one, so exactly interior (+ an
//     explicit final trim). DST and JEF recover trims from jump runs and PES from the trim flag on
//     every later jump, so long or plain jumps may read back as extra trims: at least interior.
//   - Header extents (DST/JEF/XXX) match the extents of the records read back and cover the
//     stitches; DST trims jitter by 2 units and are removed on reading, so DST gets 2 units.
import { describe, expect, it } from 'vitest';
import {
  FORMATS,
  countCommands,
  readEmbroidery,
  writeEmbroidery,
  type FormatId,
  type StitchPlan,
  type StitchRecord,
} from '../../src/index';
import { buildFixture, FIXTURE_NAMES } from './fixtures';
import { expectHeaderExtents, HEADER_FORMATS, type Box } from './headers';

const FORMAT_IDS = Object.keys(FORMATS) as FormatId[];

/** Which raw color blocks hold a stitch. */
function sewnMask(p: StitchPlan): boolean[] {
  const sewn: boolean[] = [false];
  for (const r of p.records) {
    if (r.cmd === 'color') sewn.push(false);
    else if (r.cmd === 'stitch') sewn[sewn.length - 1] = true;
  }
  return sewn;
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

const endsWithTrim = (p: StitchPlan): boolean =>
  p.records.filter((r) => r.cmd !== 'end').at(-1)?.cmd === 'trim';

const stitchesOf = (rs: StitchRecord[]): [number, number][] =>
  rs.filter((r) => r.cmd === 'stitch').map((r) => [r.x, r.y]);

function box(points: [number, number][]): Box | null {
  if (points.length === 0) return null;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

describe('format matrix (our writer -> our reader)', () => {
  for (const fmt of FORMAT_IDS) {
    describe(fmt, () => {
      it.each(FIXTURE_NAMES)('%s', (name) => {
        const fixture = buildFixture(name);
        const bytes = writeEmbroidery(fmt, fixture);
        const back = readEmbroidery(`in.${FORMATS[fmt].ext}`, bytes);
        const c = countCommands(back);
        const mask = sewnMask(fixture);
        const sewn = mask.filter(Boolean).length;
        const stitches = stitchesOf(fixture.records);

        expect(c.stitch).toBe(stitches.length);
        const got = stitchesOf(back.records);
        const worst = got.reduce(
          (m, [x, y], i) =>
            Math.max(m, Math.abs(x - stitches[i]![0]), Math.abs(y - stitches[i]![1])),
          0,
        );
        expect(worst, 'worst stitch offset').toBeLessThanOrEqual(1);

        expect(c.color).toBe(Math.max(0, sewn - 1));
        expect(c.stop).toBe(0);
        expect(back.threads).toHaveLength(sewn);
        if (fmt === 'pes' || fmt === 'vp3' || fmt === 'xxx') {
          const expected = fixture.threads.filter((_, i) => mask[i]).map((t) => t.rgb);
          expect(back.threads.map((t) => t.rgb)).toEqual(expected);
        }

        const interior = interiorTrims(fixture);
        const explicitFinal = stitches.length > 0 && endsWithTrim(fixture) ? 1 : 0;
        if (fmt === 'exp') expect(c.trim).toBe(interior + (stitches.length > 0 ? 1 : 0));
        else if (fmt === 'vp3' || fmt === 'xxx') expect(c.trim).toBe(interior + explicitFinal);
        else expect(c.trim).toBeGreaterThanOrEqual(interior);

        if (HEADER_FORMATS.includes(fmt)) {
          const all = box(back.records.map((r): [number, number] => [r.x, r.y]));
          expectHeaderExtents(
            fmt,
            bytes,
            stitches.length || c.jump ? all : null,
            box(stitches),
            fmt === 'dst' ? 2 : 1,
          );
        }
      });
    });
  }
});
