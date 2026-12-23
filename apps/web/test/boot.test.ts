import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boot } from '../src/boot';
import { serializeDesign } from '../src/doc/file';
import type { KV } from '../src/persist/idb';
import { restoreDesign, startAutosave } from '../src/persist/autosave';
import { resetEditor, useEditor } from '../src/state/store';

const never = <T>() => new Promise<T>(() => {});

/** Every autosave a test starts, stopped after it so no listener outlives its test (#98). */
const running: { stop(): void }[] = [];
const startTracked = (kv: KV | null) => {
  const a = startAutosave(kv);
  running.push(a);
  return a;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  resetEditor();
});
afterEach(() => {
  for (const a of running.splice(0)) a.stop();
  vi.useRealTimers();
});

describe('boot', () => {
  it('renders when openKV never settles, and autosave starts with kv = null', async () => {
    const render = vi.fn();
    const start = vi.fn(startTracked);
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
      startAutosave: startTracked,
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
      get: (k) =>
        k === 'design.current'
          ? new Promise<string>((r) => (release = r))
          : Promise.resolve(undefined),
      set: async (k) => void log.push(k),
    };
    const p = boot({
      openKV: async () => kv,
      restoreDesign,
      startAutosave: startTracked,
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

  it('a slow open and a slow read each get the whole timeout, and the design is restored (#98)', async () => {
    useEditor.getState().addObject({
      type: 'shape',
      kind: 'heart',
      x: 1,
      y: 2,
      w: 20,
      h: 20,
      rot: 0,
      flip: false,
      color: [1, 2, 3],
      outlineColor: [20, 20, 20],
      outlineW: 2,
      outline: false,
      filled: true,
    } as never);
    const design = serializeDesign(useEditor.getState().doc);
    resetEditor();
    const kv: KV = {
      get: (k) =>
        new Promise((r) => setTimeout(() => r(k === 'design.current' ? design : undefined), 1400)),
      set: async () => {},
    };
    const render = vi.fn();
    const p = boot({
      openKV: () => new Promise((r) => setTimeout(() => r(kv), 1400)),
      restoreDesign,
      startAutosave: startTracked,
      render,
      timeoutMs: 1500,
    });
    await vi.advanceTimersByTimeAsync(2900);
    await p;
    expect(render).toHaveBeenCalledOnce();
    expect(useEditor.getState().doc.objects).toHaveLength(1);
    expect(useEditor.getState().saveFailed).toBe(false);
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
      startAutosave: startTracked,
      render,
      timeoutMs: 1500,
    });
    expect(render).toHaveBeenCalledOnce();
  });
});

describe('boot: storage that opens after the timeout (#27)', () => {
  /** A saved design with one heart, as autosave writes it. */
  function storedDesign(): string {
    useEditor.getState().addObject({
      type: 'shape',
      kind: 'heart',
      x: 1,
      y: 2,
      w: 20,
      h: 20,
      rot: 0,
      flip: false,
      color: [1, 2, 3],
      outlineColor: [20, 20, 20],
      outlineW: 2,
      outline: false,
      filled: true,
    } as never);
    const text = serializeDesign(useEditor.getState().doc);
    resetEditor();
    return text;
  }

  function lateKV(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    const writes: string[] = [];
    const kv: KV = {
      get: async (k) => data.get(k),
      set: async (k, v) => {
        writes.push(k);
        data.set(k, v);
      },
    };
    let open: (kv: KV) => void = () => {};
    const opening = new Promise<KV>((r) => (open = r));
    return { kv, data, writes, opening, open: () => open(kv) };
  }

  async function bootLate(s: ReturnType<typeof lateKV>) {
    let autosave: ReturnType<typeof startAutosave> | null = null;
    const p = boot({
      openKV: () => s.opening,
      restoreDesign,
      startAutosave: (kv) => (autosave = startTracked(kv)),
      attachStorage: (kv) => autosave?.attach(kv),
      render: () => {},
      timeoutMs: 1500,
    });
    await vi.advanceTimersByTimeAsync(1501);
    await p;
    expect(useEditor.getState().saveFailed).toBe(true);
    return () => autosave?.stop();
  }

  it('restores the stored design once storage opens, if nothing was edited, and then saves to it', async () => {
    const stored = storedDesign();
    const s = lateKV({ 'design.current': stored });
    const stop = await bootLate(s);
    s.open();
    await vi.advanceTimersByTimeAsync(10);
    expect(useEditor.getState().doc.objects).toHaveLength(1);
    expect(s.writes).not.toContain('design.previous');
    useEditor.getState().setName('Edited');
    await vi.advanceTimersByTimeAsync(800);
    expect(s.writes).toContain('design.current');
    expect(s.data.get('design.current')).toContain('Edited');
    expect(useEditor.getState().saveFailed).toBe(false);
    stop();
  });

  it('keeps edits made before storage opened: the stored design is set aside, then the edits are saved', async () => {
    const stored = storedDesign();
    const s = lateKV({ 'design.current': stored });
    const stop = await bootLate(s);
    useEditor.getState().setName('Typed while waiting');
    await vi.advanceTimersByTimeAsync(800);
    expect(s.writes).toEqual([]);
    s.open();
    await vi.advanceTimersByTimeAsync(10);
    expect(useEditor.getState().doc.objects).toHaveLength(0); // the board was not replaced
    expect(s.writes).toEqual(['design.previous', 'design.current']);
    expect(s.data.get('design.previous')).toBe(stored);
    expect(s.data.get('design.current')).toContain('Typed while waiting');
    expect(useEditor.getState().saveFailed).toBe(false);
    stop();
  });

  it('with nothing stored and nothing edited, clears the save warning without writing', async () => {
    const s = lateKV();
    const stop = await bootLate(s);
    s.open();
    await vi.advanceTimersByTimeAsync(10);
    expect(s.writes).toEqual([]);
    expect(useEditor.getState().saveFailed).toBe(false);
    stop();
  });

  it('storage that never opens leaves the save warning up', async () => {
    const stop = await bootLate(lateKV());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(useEditor.getState().saveFailed).toBe(true);
    stop();
  });
});
