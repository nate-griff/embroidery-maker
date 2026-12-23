import { describe, expect, it, vi } from 'vitest';
import { lazyModule } from '../src/lazyModule';

describe('lazyModule', () => {
  it('loads once, and now() has the module only after it loaded', async () => {
    const load = vi.fn(() => Promise.resolve({ a: 1 }));
    const m = lazyModule(load);
    expect(m.now()).toBeNull();
    const p = m.get();
    expect(m.get()).toBe(p);
    expect(await p).toEqual({ a: 1 });
    expect(m.now()).toEqual({ a: 1 });
    await m.get();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('tries a failed load again on the next get', async () => {
    const load = vi
      .fn<() => Promise<{ a: number }>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ a: 2 });
    const m = lazyModule(load);
    await expect(m.get()).rejects.toThrow('offline');
    expect(m.now()).toBeNull();
    expect(await m.get()).toEqual({ a: 2 });
    expect(load).toHaveBeenCalledTimes(2);
  });
});
