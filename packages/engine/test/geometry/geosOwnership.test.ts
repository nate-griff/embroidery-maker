import { describe, expect, it } from 'vitest';
import type { GeosApi } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';

// geos-wasm keeps one GEOS instance per process and the first init's options win, so this file
// starts it itself (each test file runs in its own worker) with an error handler that records
// rather than throws: a JS throw from inside GEOS's error callback would unwind past its C++
// clean-up and spoil the heap measurement.

const p = (x: number, y: number): Pt => ({ x, y });

async function start(): Promise<{ api: GeosApi; lastError: () => string }> {
  const { default: initGeosJs } = (await import('geos-wasm')) as unknown as {
    default: (config?: { errorHandler?: (m: string) => void }) => Promise<GeosApi>;
  };
  let last = '';
  const api = await initGeosJs({ errorHandler: (m) => void (last = m) });
  return { api, lastError: () => last };
}

describe('GEOSGeom_createPolygon ownership on failure (#12)', () => {
  it('frees the shell and holes of a polygon GEOS refuses, so the wrapper must not', async () => {
    // GEOS 3.13.0 capi/geos_ts_c.cpp GEOSGeom_createPolygon_r deletes its arguments when the shell
    // or a hole is not a LinearRing (trac #1111). Each call below hands it a 4,000-point line as the
    // shell and a ring as the hole; if GEOS kept them, 300 calls would hold about 20 MB and the
    // heap would grow. The control after it leaks the same shapes on purpose and must grow it.
    const { api, lastError } = await start();
    const mod = api.Module;
    const seq = (pts: Pt[]): number => {
      const buf = mod._malloc(pts.length * 16);
      for (let i = 0; i < pts.length; i++) {
        mod.HEAPF64[buf / 8 + 2 * i] = pts[i]!.x;
        mod.HEAPF64[buf / 8 + 2 * i + 1] = pts[i]!.y;
      }
      const s = api.GEOSCoordSeq_copyFromBuffer(buf, pts.length, 0, 0);
      mod._free(buf);
      return s;
    };
    const line = Array.from({ length: 4000 }, (_, i) => p(i, i % 2));
    const hole = [p(1, 1), p(2, 1), p(2, 2), p(1, 2), p(1, 1)];
    const refuse = (): void => {
      const shell = api.GEOSGeom_createLineString(seq(line));
      const holes = mod._malloc(4);
      mod.HEAP32[holes >> 2] = api.GEOSGeom_createLinearRing(seq(hole));
      expect(api.GEOSGeom_createPolygon(shell, holes, 1)).toBe(0);
      mod._free(holes);
    };
    refuse();
    expect(lastError()).toContain('Shell is not a LinearRing');
    const before = mod.HEAPF64.byteLength;
    for (let n = 0; n < 300; n++) refuse();
    expect(mod.HEAPF64.byteLength).toBe(before);

    // control: the same shapes, kept, do grow the heap, so the check above can fail
    for (let n = 0; n < 300; n++) {
      api.GEOSGeom_createLineString(seq(line));
      api.GEOSGeom_createLinearRing(seq(hole));
    }
    expect(mod.HEAPF64.byteLength).toBeGreaterThan(before);
  }, 60_000);
});
