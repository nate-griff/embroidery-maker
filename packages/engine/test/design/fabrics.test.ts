import { describe, expect, it } from 'vitest';
import { stitchFill } from '../../src/elements/fill';
import { stitchSatin } from '../../src/elements/satin';
import { stitchStroke } from '../../src/elements/stroke';
import { DENSITY_FACTOR, FABRICS, FABRIC_IDS } from '../../src/design/fabrics';
import {
  FILL_ROW_SPACING_BASE_MM,
  SATIN_SPACING_BASE_MM,
  fillParamsFor,
  runningParamsFor,
  satinParamsFor,
  satinUnderlayFor,
} from '../../src/design/fabric-map';
import {
  TUNE_LIMITS,
  applyTuningChanges,
  normalizeTuning,
  tunedFabric,
} from '../../src/design/tuning';
import { DENSITIES } from '../../src/design/types';

describe('fabric presets', () => {
  it('are legacy FABRICS, numbers only', () => {
    expect(FABRICS.woven).toEqual({
      pull: 0.25,
      dens: 1.0,
      ul: 20,
      satUl: 15,
      edgeRun: false,
      satMax: 6.5,
      minLetter: 5,
      appW: 30,
    });
    expect(FABRICS.knit).toMatchObject({ pull: 0.4, dens: 1.1, ul: 16, satUl: 12, satMax: 6 });
    expect(FABRICS.fleece).toMatchObject({ pull: 0.45, dens: 1.0, ul: 15, minLetter: 7 });
    expect(FABRICS.towel).toMatchObject({ pull: 0.45, dens: 0.9, ul: 14, satUl: 10, satMax: 5 });
    expect(DENSITY_FACTOR).toEqual({ light: 1.3, normal: 1, dense: 0.8 });
  });
});

describe('tuning', () => {
  it('clamps to legacy limits and rounds to 0.01', () => {
    const t = normalizeTuning({ woven: { pull: 9, dens: 0.123456, satMax: 1, edgeRun: 1 } });
    expect(t.woven).toEqual({ pull: TUNE_LIMITS.pull[1], dens: 0.65, satMax: 3, edgeRun: true });
  });

  it('drops unknown fabrics, unknown keys, bad numbers and values equal to the preset', () => {
    const t = normalizeTuning({
      silk: { pull: 0.3 },
      knit: { pull: 0.4, appW: 50, ul: 'x', minLetter: Number.NaN, satUl: 14 },
      towel: { pull: 0.45 },
    });
    expect(t).toEqual({ knit: { satUl: 14 } });
    expect(normalizeTuning('EMT1:abc')).toEqual({});
    expect(normalizeTuning(null)).toEqual({});
  });

  it('gives the tuned preset', () => {
    expect(tunedFabric('knit', { knit: { satMax: 4.5 } })).toEqual({
      ...FABRICS.knit,
      satMax: 4.5,
    });
    expect(tunedFabric('knit')).toEqual(FABRICS.knit);
    expect(tunedFabric('knit', { knit: { satMax: 99 } }).satMax).toBe(TUNE_LIMITS.satMax[1]);
  });

  it('applies changes like legacy tuneSet and lists them', () => {
    const r = applyTuningChanges({}, 'towel', { satMax: 4, edgeRun: true, ul: 14 });
    expect(r.tuning).toEqual({ towel: { satMax: 4 } });
    expect(r.changes).toEqual([{ key: 'satMax', from: 5, to: 4 }]);
    const back = applyTuningChanges(r.tuning, 'towel', { satMax: 5 });
    expect(back.tuning).toEqual({});
    expect(back.changes).toEqual([{ key: 'satMax', from: 4, to: 5 }]);
  });
});

describe('applyTuningChanges with undefined values (#43)', () => {
  it('an undefined edgeRun leaves the setting unchanged, on either preset value', () => {
    for (const id of ['woven', 'towel'] as const) {
      const r = applyTuningChanges({}, id, { edgeRun: undefined });
      expect(r.changes).toEqual([]);
      expect(r.tuning).toEqual({});
    }
  });
});

describe('fabric map', () => {
  it('maps row spacing from legacy density ratios', () => {
    for (const id of FABRIC_IDS)
      for (const d of DENSITIES) {
        const f = FABRICS[id];
        expect(fillParamsFor(f, d).rowSpacingMM).toBeCloseTo(
          FILL_ROW_SPACING_BASE_MM * DENSITY_FACTOR[d] * f.dens,
          12,
        );
        expect(satinParamsFor(f, d).zigzagSpacingMM).toBeCloseTo(
          SATIN_SPACING_BASE_MM * DENSITY_FACTOR[d] * f.dens,
          12,
        );
      }
    expect(fillParamsFor(FABRICS.woven, 'normal').rowSpacingMM).toBe(0.25);
    expect(satinParamsFor(FABRICS.woven, 'normal').zigzagSpacingMM).toBe(0.4);
  });

  it('maps pull compensation and underlay spacing', () => {
    const fill = fillParamsFor(FABRICS.knit, 'normal', { angleDeg: 30 });
    expect(fill).toMatchObject({
      angleDeg: 30,
      pullCompMM: [0.4, 0.4],
      fillUnderlay: true,
      underlayRowSpacingMM: 1.6,
      maxStitchLengthMM: 3.5,
      underlayInsetMM: 0.4,
      underlayMaxStitchLengthMM: 3,
    });
    const sat = satinParamsFor(FABRICS.knit, 'normal', 5);
    expect(sat.pullCompMM).toEqual([0.45, 0.45]);
    // Ink/Stitch's zigzag underlay spacing is peak to peak: twice legacy's gap between rows.
    expect(sat.zigzagUnderlaySpacingMM).toBeCloseTo(2.4, 12);
    // Legacy caps satin pull on narrow columns: max(0.12, 0.28 × width).
    expect(satinParamsFor(FABRICS.knit, 'normal', 1).pullCompMM).toEqual([0.28, 0.28]);
    expect(satinParamsFor(FABRICS.knit, 'normal', 0.2).pullCompMM).toEqual([0.12, 0.12]);
  });

  it('picks satin underlay by width', () => {
    expect(satinUnderlayFor(1)).toEqual({ centerWalk: true, contour: false, zigzag: false });
    expect(satinUnderlayFor(3)).toEqual({ centerWalk: false, contour: true, zigzag: false });
    expect(satinUnderlayFor(5)).toEqual({ centerWalk: false, contour: true, zigzag: true });
    expect(satinUnderlayFor(undefined)).toEqual({ centerWalk: false, contour: true, zigzag: true });
    const narrow = satinParamsFor(FABRICS.woven, 'normal', 1);
    expect([narrow.centerWalk, narrow.contourUnderlay, narrow.zigzagUnderlay]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('treats a width that is not a finite, non-negative number as unknown', () => {
    for (const w of [Number.NaN, -1, Infinity])
      expect(satinParamsFor(FABRICS.woven, 'normal', w)).toEqual(
        satinParamsFor(FABRICS.woven, 'normal'),
      );
  });

  it('returns params that share nothing with the defaults, and frozen presets', () => {
    const a = fillParamsFor(FABRICS.woven);
    a.pullCompPercent[0] = 9;
    expect(fillParamsFor(FABRICS.woven).pullCompPercent[0]).toBe(0);
    const s = satinParamsFor(FABRICS.woven);
    s.shortStitchInset.push(1);
    expect(satinParamsFor(FABRICS.woven).shortStitchInset).not.toContain(1);
    const r = runningParamsFor();
    r.beanRepeats.push(3);
    expect(runningParamsFor().beanRepeats).not.toContain(3);
    expect(Object.isFrozen(FABRICS.woven)).toBe(true);
    expect(Object.isFrozen(FABRICS)).toBe(true);
  });

  it('uses legacy running stitch length', () => {
    expect(runningParamsFor().stitchLengthMM).toEqual([2.5]);
  });

  it('gives params the stitchers accept, for every fabric and density', async () => {
    const { loadGeometry } = await import('../../src/geometry/geos');
    const geom = await loadGeometry();
    const P = (x: number, y: number) => ({ x, y });
    const line = (a: [number, number], b: [number, number]) => ({
      start: P(...a),
      segments: [{ kind: 'line' as const, to: P(...b) }],
      closed: false,
    });
    const square = [[P(0, 0), P(10, 0), P(10, 10), P(0, 10)]];
    const rails = [line([0, 0], [20, 0]), line([0, 3], [20, 3])];
    const thread = { rgb: [200, 30, 40] as [number, number, number], name: 'red' };
    const extremes = [
      ...FABRIC_IDS.map((id) => FABRICS[id]),
      {
        ...FABRICS.woven,
        dens: TUNE_LIMITS.dens[0],
        ul: TUNE_LIMITS.ul[0],
        satUl: TUNE_LIMITS.satUl[0],
        pull: TUNE_LIMITS.pull[1],
      },
      {
        ...FABRICS.towel,
        dens: TUNE_LIMITS.dens[1],
        ul: TUNE_LIMITS.ul[1],
        satUl: TUNE_LIMITS.satUl[1],
        pull: 0,
      },
    ];
    for (const f of extremes)
      for (const d of DENSITIES) {
        expect(
          stitchSatin(
            rails.map((r, i) => (i ? line([0, 1], [20, 1]) : r)),
            satinParamsFor(f, d, 1),
            thread,
          ).groups.length,
        ).toBeGreaterThan(0);
        expect(stitchFill(square, fillParamsFor(f, d), thread, geom).groups.length).toBeGreaterThan(
          0,
        );
        expect(stitchSatin(rails, satinParamsFor(f, d, 3), thread).groups.length).toBeGreaterThan(
          0,
        );
        expect(stitchStroke([[P(0, 0), P(30, 0)]], runningParamsFor(), thread).length).toBe(1);
      }
  });
});
