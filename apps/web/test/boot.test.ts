import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boot } from '../src/boot';
import type { KV } from '../src/persist/idb';
import { restoreDesign, startAutosave } from '../src/persist/autosave';
import { resetEditor, useEditor } from '../src/state/store';

const never = <T>() => new Promise<T>(() => {});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  resetEditor();
});
afterEach(() => vi.useRealTimers());

describe('boot', () => {
  it('renders when openKV never settles, and autosave starts with kv = null', async () => {
    const render = vi.fn();
    const start = vi.fn(startAutosave);
    const p = boot({
      openKV: () => never<KV>(),
      restoreDesign,
      startAutosave: start,
      render,
      timeoutMs: 1500,
    });
    await vi.advanceTimersByTimeAsync(1499);
    expect(render).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    await p;
    expect(render).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledWith(null);
    expect(useEditor.getState().saveFailed).toBe(true);
  });

  it('renders when kv.get never settles, and a late answer cannot overwrite the doc', async () => {
    const render = vi.fn();
    let release: (v: string) => void = () => {};
    const kv: KV = {
      get: () => new Promise<string>((r) => (release = r)),
      set: async () => {},
    };
    const p = boot({
      openKV: async () => kv,
      restoreDesign,
      startAutosave,
      render,
      timeoutMs: 1500,
    });
    await vi.advanceTimersByTimeAsync(1501);
    await p;
    expect(render).toHaveBeenCalledOnce();
    release(
      JSON.stringify({
        app: 'embroidery-maker',
        objects: [{ type: 'shape', x: 0, y: 0, w: 1, h: 1 }],
      }),
    );
    await vi.advanceTimersByTimeAsync(10);
    expect(useEditor.getState().doc.objects).toHaveLength(0);
  });

  it('a timed-out get that answers late is set aside before the first save', async () => {
    const log: string[] = [];
    let release: (v: string) => void = () => {};
    const kv: KV = {
      get: () => new Promise<string>((r) => (release = r)),
      set: async (k) => void log.push(k),
    };
    const p = boot({
      openKV: async () => kv,
      restoreDesign,
      startAutosave,
      render: () => {},
      timeoutMs: 1500,
    });
    await vi.advanceTimersByTimeAsync(1501);
    await p;
    useEditor.getState().setName('Edited');
    await vi.advanceTimersByTimeAsync(2000);
    expect(log).toEqual([]); // no write while the read is outstanding
    release(
      JSON.stringify({
        app: 'embroidery-maker',
        objects: [{ id: 1, type: 'shape', x: 0, y: 0, w: 1, h: 1, rot: 0 }],
      }),
    );
    await vi.advanceTimersByTimeAsync(10);
    expect(log).toEqual(['design.previous', 'design.current']);
  });

  it('renders when startAutosave throws', async () => {
    const render = vi.fn();
    await boot({
      openKV: async () => null as never,
      restoreDesign,
      startAutosave: () => {
        throw new Error('boom');
      },
      render,
      timeoutMs: 1500,
    });
    expect(render).toHaveBeenCalledOnce();
  });

  it('renders when openKV rejects', async () => {
    const render = vi.fn();
    await boot({
      openKV: () => Promise.reject(new Error('x')),
      restoreDesign,
      startAutosave,
      render,
      timeoutMs: 1500,
    });
    expect(render).toHaveBeenCalledOnce();
  });
});
