import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegisterSWOptions } from 'vite-plugin-pwa/types';
import { BUILD_ID, startPwa } from '../../src/pwa/register';
import { resetUpdate, useUpdate, WORKER_LOAD_FAILED } from '../../src/pwa/updateState';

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

/** A stand-in for sessionStorage. */
function memorySession(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

/** A stand-in for navigator.serviceWorker: `controller` and its controllerchange event. */
function fakeContainer(controller: object | null, active = controller !== null) {
  const target = new EventTarget() as EventTarget & {
    controller: object | null;
    getRegistration(): Promise<object | undefined>;
  };
  target.controller = controller;
  target.getRegistration = () => Promise.resolve(active ? { active: {} } : undefined);
  return {
    container: target as unknown as ServiceWorkerContainer,
    /** A new worker takes control of this page. */
    takeOver() {
      target.controller = {};
      target.dispatchEvent(new Event('controllerchange'));
    },
  };
}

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

  // (kept early in the file: startPwa's window listeners outlive each test)
  it('a planner worker that fails to load shows the prompt only when a new version waits (#39)', async () => {
    const sw = fakeRegister();
    const page = fakeContainer({});
    let waiting = false;
    (page.container as unknown as { getRegistration(): Promise<object> }).getRegistration = () =>
      Promise.resolve(waiting ? { active: {}, waiting: {} } : { active: {} });
    startPwa({ registerSW: sw.registerSW, flush: async () => {}, serviceWorker: page.container });
    window.dispatchEvent(new Event(WORKER_LOAD_FAILED));
    await tick();
    expect(useUpdate.getState().ready).toBe(false); // a crash, not an update
    waiting = true;
    window.dispatchEvent(new Event(WORKER_LOAD_FAILED));
    await tick();
    expect(useUpdate.getState().ready).toBe(true);
    expect(useUpdate.getState().accept).toBeTypeOf('function');
  });

  it('marks the prompt busy from the tap until the reload (#39)', () => {
    const sw = fakeRegister();
    startPwa({ registerSW: sw.registerSW, flush: () => new Promise(() => {}), reload: () => {} });
    sw.opts().onNeedRefresh!();
    expect(useUpdate.getState().busy).toBe(false);
    useUpdate.getState().accept!();
    expect(useUpdate.getState().busy).toBe(true);
  });

  it('saves the design before it lets the new version take over, then reloads', async () => {
    const sw = fakeRegister();
    const page = fakeContainer({});
    const reload = vi.fn(() => sw.calls.push('reload'));
    const flush = vi.fn(async () => {
      await tick();
      sw.calls.push('flush');
    });
    startPwa({ registerSW: sw.registerSW, flush, reload, serviceWorker: page.container });
    sw.opts().onNeedRefresh!();
    useUpdate.getState().accept!();
    await vi.waitFor(() => expect(sw.updateSW).toHaveBeenCalledTimes(1));
    expect(sw.calls).toEqual(['flush', 'updateSW']);
    expect(reload).not.toHaveBeenCalled();
    // The new worker takes control: only now does the page reload, once.
    page.takeOver();
    sw.opts().onNeedReload!();
    expect(sw.calls).toEqual(['flush', 'updateSW', 'reload']);
  });

  it('reloads after the tap on a page opened on the first visit (no worker controlled it then)', async () => {
    const sw = fakeRegister();
    const page = fakeContainer(null);
    const reload = vi.fn();
    startPwa({
      registerSW: sw.registerSW,
      flush: async () => {},
      reload,
      serviceWorker: page.container,
    });
    // The first worker claims the page: not an update.
    page.takeOver();
    expect(reload).not.toHaveBeenCalled();
    expect(useUpdate.getState().ready).toBe(false);
    sw.opts().onNeedRefresh!();
    useUpdate.getState().accept!();
    await vi.waitFor(() => expect(sw.updateSW).toHaveBeenCalledTimes(1));
    page.takeOver();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads after the tap when the page had no worker in charge but one was waiting', async () => {
    const sw = fakeRegister();
    const page = fakeContainer(null); // a Shift-reload: no controller, a new worker already waiting
    const reload = vi.fn();
    startPwa({
      registerSW: sw.registerSW,
      flush: async () => {},
      reload,
      serviceWorker: page.container,
    });
    sw.opts().onNeedRefresh!();
    useUpdate.getState().accept!();
    await vi.waitFor(() => expect(sw.updateSW).toHaveBeenCalledTimes(1));
    page.takeOver();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads anyway when no new worker takes over after the tap', async () => {
    vi.useFakeTimers();
    const sw = fakeRegister();
    const reload = vi.fn();
    startPwa({
      registerSW: sw.registerSW,
      flush: async () => {},
      reload,
      serviceWorker: fakeContainer(null).container,
    });
    sw.opts().onNeedRefresh!();
    useUpdate.getState().accept!();
    await vi.advanceTimersByTimeAsync(0);
    expect(sw.updateSW).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads with a note to finish the update when the new worker is still waiting after the tap (#123)', async () => {
    vi.useFakeTimers();
    const sw = fakeRegister();
    const page = fakeContainer({});
    (page.container as unknown as { getRegistration(): Promise<object> }).getRegistration = () =>
      Promise.resolve({ active: {}, waiting: {} });
    const session = memorySession();
    const reload = vi.fn();
    startPwa({
      registerSW: sw.registerSW,
      flush: async () => {},
      reload,
      serviceWorker: page.container,
      session,
    });
    sw.opts().onNeedRefresh!();
    useUpdate.getState().accept!();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(session.getItem('em-pwa-finish-update')).toBe('1');
  });

  it('leaves no note when nothing is waiting at the reload', async () => {
    vi.useFakeTimers();
    const sw = fakeRegister();
    const session = memorySession();
    const reload = vi.fn();
    startPwa({
      registerSW: sw.registerSW,
      flush: async () => {},
      reload,
      serviceWorker: fakeContainer({}).container,
      session,
    });
    sw.opts().onNeedRefresh!();
    useUpdate.getState().accept!();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(session.getItem('em-pwa-finish-update')).toBeNull();
  });

  it('after such a reload, asks the waiting worker to take over and loads the new build once it has', async () => {
    vi.useFakeTimers();
    const sw = fakeRegister();
    const page = fakeContainer({});
    const waiting = { postMessage: vi.fn() };
    let reg: object = { active: { state: 'activated' }, waiting };
    (page.container as unknown as { getRegistration(): Promise<object> }).getRegistration = () =>
      Promise.resolve(reg);
    const session = memorySession({ 'em-pwa-finish-update': '1' });
    const isStale = vi.fn(async () => true);
    const reload = vi.fn();
    startPwa({
      registerSW: sw.registerSW,
      flush: async () => {},
      reload,
      serviceWorker: page.container,
      session,
      isStale,
    });
    expect(session.getItem('em-pwa-finish-update')).toBeNull(); // only this one page load
    await vi.advanceTimersByTimeAsync(0);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(isStale).not.toHaveBeenCalled();
    reg = { active: { state: 'activated' } };
    await vi.advanceTimersByTimeAsync(250);
    expect(isStale).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('after such a reload, stays put when the page already runs the new build', async () => {
    vi.useFakeTimers();
    const sw = fakeRegister();
    const page = fakeContainer({});
    (page.container as unknown as { getRegistration(): Promise<object> }).getRegistration = () =>
      Promise.resolve({ active: { state: 'activated' } });
    const reload = vi.fn();
    startPwa({
      registerSW: sw.registerSW,
      flush: async () => {},
      reload,
      serviceWorker: page.container,
      session: memorySession({ 'em-pwa-finish-update': '1' }),
      isStale: async () => false,
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reload).not.toHaveBeenCalled();
  });

  it('after such a reload, gives up on a worker that never takes over without reloading again', async () => {
    vi.useFakeTimers();
    const sw = fakeRegister();
    const page = fakeContainer({});
    (page.container as unknown as { getRegistration(): Promise<object> }).getRegistration = () =>
      Promise.resolve({ active: { state: 'activated' }, waiting: { postMessage() {} } });
    const isStale = vi.fn(async () => true);
    const reload = vi.fn();
    startPwa({
      registerSW: sw.registerSW,
      flush: async () => {},
      reload,
      serviceWorker: page.container,
      session: memorySession({ 'em-pwa-finish-update': '1' }),
      isStale,
    });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(isStale).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('a page without the note does not look for a newer build', async () => {
    const sw = fakeRegister();
    const isStale = vi.fn(async () => true);
    startPwa({
      registerSW: sw.registerSW,
      flush: async () => {},
      serviceWorker: fakeContainer({}).container,
      session: memorySession(),
      isStale,
    });
    await tick();
    expect(isStale).not.toHaveBeenCalled();
  });

  it('starts the reload again if the page is still here a while later (#123)', async () => {
    vi.useFakeTimers();
    const sw = fakeRegister();
    const page = fakeContainer({});
    const reload = vi.fn();
    startPwa({
      registerSW: sw.registerSW,
      flush: async () => {},
      reload,
      serviceWorker: page.container,
    });
    sw.opts().onNeedRefresh!();
    useUpdate.getState().accept!();
    await vi.advanceTimersByTimeAsync(0);
    page.takeOver();
    expect(reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(reload).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reload).toHaveBeenCalledTimes(2); // once more only
  });

  it('does not wait forever for a save that hangs (pagehide still keeps a copy)', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sw = fakeRegister();
    startPwa({ registerSW: sw.registerSW, flush: () => new Promise<void>(() => {}) });
    sw.opts().onNeedRefresh!();
    useUpdate.getState().accept!();
    await vi.advanceTimersByTimeAsync(2_999);
    expect(sw.updateSW).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(sw.updateSW).toHaveBeenCalledTimes(1);
  });

  it("a Shift-reloaded page (worker active, not in control) treats another tab's update as an update", async () => {
    const sw = fakeRegister();
    const page = fakeContainer(null, true);
    const reload = vi.fn();
    startPwa({
      registerSW: sw.registerSW,
      flush: async () => {},
      reload,
      serviceWorker: page.container,
    });
    await tick();
    page.takeOver();
    expect(reload).not.toHaveBeenCalled();
    expect(useUpdate.getState().ready).toBe(true);
  });

  it('a chunk of this build that no longer loads shows the prompt, and the tap reloads', async () => {
    const sw = fakeRegister();
    const reload = vi.fn();
    startPwa({ registerSW: sw.registerSW, flush: async () => {}, reload });
    window.dispatchEvent(new Event('vite:preloadError'));
    expect(useUpdate.getState().ready).toBe(true);
    useUpdate.getState().accept!();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(sw.updateSW).not.toHaveBeenCalled();
  });

  it("leaves the plugin's own reload switched off", () => {
    const sw = fakeRegister();
    const reload = vi.fn();
    startPwa({ registerSW: sw.registerSW, flush: async () => {}, reload });
    expect(sw.opts().onNeedReload).toBeTypeOf('function');
    sw.opts().onNeedReload!();
    expect(reload).not.toHaveBeenCalled();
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
    const page = fakeContainer({});
    const reload = vi.fn();
    const flush = vi.fn(async () => {});
    startPwa({ registerSW: sw.registerSW, flush, reload, serviceWorker: page.container });
    // Another tab tapped: the new worker takes this page over without a prompt here first.
    page.takeOver();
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
