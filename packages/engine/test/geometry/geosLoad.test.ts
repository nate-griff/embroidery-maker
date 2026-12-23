import { afterEach, describe, expect, it, vi } from 'vitest';

// loadGeometry's memo is module state: each test gets a fresh copy of the module and its own
// geos-wasm mock, so the shared instance in geos.test.ts is untouched (#12).
afterEach(() => {
  vi.doUnmock('geos-wasm');
  vi.resetModules();
});

const fakeApi = () => ({ GEOSversion: () => '3.13.0-fake' });

describe('loadGeometry memo', () => {
  it('starts GEOS once for concurrent first calls', async () => {
    const init = vi.fn(async () => fakeApi());
    vi.doMock('geos-wasm', () => ({ default: init }));
    const { loadGeometry } = await import('../../src/geometry/geos');
    const [a, b, c] = await Promise.all([loadGeometry(), loadGeometry(), loadGeometry()]);
    expect(init).toHaveBeenCalledTimes(1);
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(a.version).toBe('3.13.0-fake');
  });

  it('does not cache a failed load: every waiter sees the failure, and a later call retries', async () => {
    const init = vi
      .fn<() => Promise<ReturnType<typeof fakeApi>>>()
      .mockRejectedValueOnce(new Error('wasm fetch failed'))
      .mockImplementation(async () => fakeApi());
    vi.doMock('geos-wasm', () => ({ default: init }));
    const { loadGeometry } = await import('../../src/geometry/geos');
    const first = await Promise.allSettled([loadGeometry(), loadGeometry()]);
    expect(first.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(init).toHaveBeenCalledTimes(1);
    const geom = await loadGeometry();
    expect(geom.version).toBe('3.13.0-fake');
    expect(init).toHaveBeenCalledTimes(2);
    expect(await loadGeometry()).toBe(geom);
    expect(init).toHaveBeenCalledTimes(2);
  });
});
