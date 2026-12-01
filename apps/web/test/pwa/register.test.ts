import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegisterSWOptions } from 'vite-plugin-pwa/types';
import { BUILD_ID, startPwa } from '../../src/pwa/register';
import { resetUpdate, useUpdate } from '../../src/pwa/updateState';

/** A stand-in for virtual:pwa-register's registerSW that records its options. */
function fakeRegister() {
  const calls: string[] = [];
  let opts: RegisterSWOptions = {};
  const updateSW = vi.fn(async () => {
    calls.push('updateSW');
  });
  const registerSW = vi.fn((o: RegisterSWOptions) => {
    opts = o;
    return updateSW;
  });
  return { registerSW, updateSW, calls, opts: () => opts };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(resetUpdate);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('startPwa', () => {
  it('registers once and shows nothing until a new version is waiting', () => {
    const sw = fakeRegister();
    startPwa({ registerSW: sw.registerSW, flush: async () => {} });
    expect(sw.registerSW).toHaveBeenCalledTimes(1);
    expect(useUpdate.getState().ready).toBe(false);
    expect(useUpdate.getState().accept).toBeNull();
    sw.opts().onNeedRefresh!();
    expect(useUpdate.getState().ready).toBe(true);
    expect(useUpdate.getState().accept).toBeTypeOf('function');
  });

  it('saves the design before it lets the new version take over, then reloads', async () => {
    const sw = fakeRegister();
    const reload = vi.fn(() => sw.calls.push('reload'));
    const flush = vi.fn(async () => {
      await tick();
      sw.calls.push('flush');
    });
    startPwa({ registerSW: sw.registerSW, flush, reload });
    sw.opts().onNeedRefresh!();
    useUpdate.getState().accept!();
    await vi.waitFor(() => expect(sw.updateSW).toHaveBeenCalledTimes(1));
    expect(sw.calls).toEqual(['flush', 'updateSW']);
    expect(reload).not.toHaveBeenCalled();
    // The new worker takes control: only now does the page reload.
    sw.opts().onNeedReload!();
    expect(sw.calls).toEqual(['flush', 'updateSW', 'reload']);
  });

  it('still updates when saving fails', async () => {
    const sw = fakeRegister();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    startPwa({ registerSW: sw.registerSW, flush: () => Promise.reject(new Error('no IDB')) });
    sw.opts().onNeedRefresh!();
    useUpdate.getState().accept!();
    await vi.waitFor(() => expect(sw.updateSW).toHaveBeenCalledTimes(1));
  });

  it('a second tap while the first is running does nothing more', async () => {
    const sw = fakeRegister();
    let release!: () => void;
    const flush = vi.fn(() => new Promise<void>((r) => (release = r)));
    startPwa({ registerSW: sw.registerSW, flush });
    sw.opts().onNeedRefresh!();
    useUpdate.getState().accept!();
    useUpdate.getState().accept!();
    release();
    await vi.waitFor(() => expect(sw.updateSW).toHaveBeenCalled());
    await tick();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(sw.updateSW).toHaveBeenCalledTimes(1);
  });

  it('never reloads a page whose person has not tapped (another tab took the update)', async () => {
    const sw = fakeRegister();
    const reload = vi.fn();
    const flush = vi.fn(async () => {});
    startPwa({ registerSW: sw.registerSW, flush, reload });
    sw.opts().onNeedRefresh!();
    sw.opts().onNeedReload!();
    expect(reload).not.toHaveBeenCalled();
    expect(useUpdate.getState().ready).toBe(true);
    // The new version already controls this page, so the tap saves and reloads directly.
    useUpdate.getState().accept!();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(flush).toHaveBeenCalledTimes(1);
    expect(sw.updateSW).not.toHaveBeenCalled();
  });

  it('looks for a new version every interval while online', () => {
    vi.useFakeTimers();
    const sw = fakeRegister();
    const update = vi.fn(() => Promise.resolve());
    startPwa({ registerSW: sw.registerSW, flush: async () => {}, intervalMs: 1000 });
    sw.opts().onRegisteredSW!('sw.js', { update } as unknown as ServiceWorkerRegistration);
    vi.advanceTimersByTime(1000);
    expect(update).toHaveBeenCalledTimes(1);
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.advanceTimersByTime(1000);
    expect(update).toHaveBeenCalledTimes(1);
    online.mockReturnValue(true);
    vi.advanceTimersByTime(1000);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('marks the page with its build', () => {
    startPwa({ registerSW: fakeRegister().registerSW, flush: async () => {} });
    expect(document.documentElement.dataset.build).toBe(BUILD_ID);
    expect(BUILD_ID).toBe('dev');
  });
});
