import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializeDesign } from '../../src/doc/file';
import { openKV, type KV } from '../../src/persist/idb';
import {
  PENDING_KEY,
  restoreDesign,
  SAVED_AT_KEY,
  startAutosave,
} from '../../src/persist/autosave';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

let n = 0;
const freshKV = () => openKV(`test-db-${++n}`);
const add = () =>
  useEditor.getState().addObject({
    type: 'shape',
    shape: 'heart',
    x: 1,
    y: 2,
    w: 20,
    h: 20,
    rot: 0,
    color: [1, 2, 3],
    fill: true,
  } as never);

function memKV(): KV {
  const m = new Map<string, string>();
  return { get: async (k) => m.get(k), set: async (k, v) => void m.set(k, v) };
}

function spyKV(inner: KV) {
  const sets: string[] = [];
  const kv: KV = {
    get: (k) => inner.get(k),
    set: async (k, v) => {
      sets.push(v);
      await inner.set(k, v);
    },
  };
  return { kv, sets };
}

beforeEach(() => {
  // fake-indexeddb schedules with setImmediate, so only the debounce timers are faked.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  resetEditor();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('autosave', () => {
  it('saves once, 700 ms after an edit', async () => {
    const { kv, sets } = spyKV(memKV());
    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(699);
    expect(sets).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(sets).toHaveLength(1);
    expect(sets[0]).toBe(serializeDesign(useEditor.getState().doc));
    a.stop();
  });

  it('three edits 200 ms apart save once', async () => {
    const { kv, sets } = spyKV(memKV());
    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(200);
    add();
    await vi.advanceTimersByTimeAsync(200);
    add();
    await vi.advanceTimersByTimeAsync(699);
    expect(sets).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(sets).toHaveLength(1);
    a.stop();
  });

  it('a rename alone triggers a save', async () => {
    const { kv, sets } = spyKV(memKV());
    const a = startAutosave(kv);
    useEditor.getState().setName('Hat');
    await vi.advanceTimersByTimeAsync(701);
    expect(sets).toHaveLength(1);
    expect(JSON.parse(sets[0]!).name).toBe('Hat');
    a.stop();
  });

  it('does nothing until something changes', async () => {
    const { kv, sets } = spyKV(memKV());
    const a = startAutosave(kv);
    await vi.advanceTimersByTimeAsync(2000);
    expect(sets).toHaveLength(0);
    expect(useEditor.getState().saveFailed).toBe(false);
    a.stop();
  });

  it('pagehide 100 ms after an edit saves immediately', async () => {
    const { kv, sets } = spyKV(memKV());
    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(100);
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(0);
    expect(sets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(sets).toHaveLength(1);
    a.stop();
  });

  it('visibilitychange to hidden flushes; to visible does not', async () => {
    const { kv, sets } = spyKV(memKV());
    const a = startAutosave(kv);
    add();
    let state: DocumentVisibilityState = 'visible';
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(sets).toHaveLength(0);
    state = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(sets).toHaveLength(1);
    spy.mockRestore();
    a.stop();
  });

  it('flush with nothing pending saves nothing', async () => {
    const { kv, sets } = spyKV(memKV());
    const a = startAutosave(kv);
    await a.flush();
    expect(sets).toHaveLength(0);
    a.stop();
  });

  it('stop removes the listeners and cancels a pending save', async () => {
    const { kv, sets } = spyKV(memKV());
    const a = startAutosave(kv);
    add();
    a.stop();
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(sets).toHaveLength(0);
  });

  it('a failing set raises saveFailed and the next good save clears it', async () => {
    const inner = memKV();
    let fail = true;
    const kv: KV = {
      get: (k) => inner.get(k),
      set: async (k, v) => {
        if (fail) throw new Error('quota');
        await inner.set(k, v);
      },
    };
    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(701);
    expect(useEditor.getState().saveFailed).toBe(true);
    fail = false;
    add();
    await vi.advanceTimersByTimeAsync(701);
    expect(useEditor.getState().saveFailed).toBe(false);
    a.stop();
  });

  it('kv = null (IndexedDB unavailable) sets saveFailed on the first change; the app still edits', async () => {
    const a = startAutosave(null);
    expect(useEditor.getState().saveFailed).toBe(false);
    add();
    expect(useEditor.getState().saveFailed).toBe(true);
    expect(useEditor.getState().doc.objects).toHaveLength(1);
    a.stop();
  });
});

describe('restoreDesign', () => {
  it('loads the saved doc without history and shows the welcome toast after 400 ms', async () => {
    const kv = await freshKV();
    const a = startAutosave(kv);
    add();
    useEditor.getState().setName('Cap');
    await a.flush();
    a.stop();
    const saved = serializeDesign(useEditor.getState().doc);

    resetEditor();
    expect(await restoreDesign(kv)).toBe(true);
    expect(serializeDesign(useEditor.getState().doc)).toBe(saved);
    expect(useEditor.getState().canUndo).toBe(false);
    expect(useEditor.getState().toast).toBeNull();
    await vi.advanceTimersByTimeAsync(399);
    expect(useEditor.getState().toast).toBeNull();
    await vi.advanceTimersByTimeAsync(2);
    expect(useEditor.getState().toast?.text).toBe(strings.welcomeBack);
  });

  it('an empty saved design restores nothing', async () => {
    const kv = await freshKV();
    await kv.set('design.current', serializeDesign(useEditor.getState().doc));
    expect(await restoreDesign(kv)).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(useEditor.getState().toast).toBeNull();
  });

  it('nothing stored restores nothing', async () => {
    expect(await restoreDesign(await freshKV())).toBe(false);
  });

  it('kv = null restores nothing', async () => {
    expect(await restoreDesign(null)).toBe(false);
  });

  it('corrupt stored text restores nothing and does not throw', async () => {
    const kv = await freshKV();
    await kv.set('design.current', '{not json');
    expect(await restoreDesign(kv)).toBe(false);
    await kv.set('design.current', JSON.stringify({ app: 'other', objects: [1] }));
    expect(await restoreDesign(kv)).toBe(false);
    expect(useEditor.getState().doc.objects).toHaveLength(0);
  });

  it('a kv whose get rejects restores nothing and does not throw', async () => {
    const kv: KV = { get: () => Promise.reject(new Error('x')), set: async () => {} };
    expect(await restoreDesign(kv)).toBe(false);
  });
});

describe('openKV', () => {
  it('round-trips values', async () => {
    const kv = await freshKV();
    expect(await kv.get('a')).toBeUndefined();
    await kv.set('a', 'b');
    expect(await kv.get('a')).toBe('b');
  });

  it('rejects when indexedDB is missing so the caller can fall back to null', async () => {
    const real = globalThis.indexedDB;
    // @ts-expect-error simulate a browser without IndexedDB
    delete globalThis.indexedDB;
    try {
      await expect(openKV('nope')).rejects.toThrow();
    } finally {
      globalThis.indexedDB = real;
    }
  });
});

describe('pagehide copy', () => {
  beforeEach(() => localStorage.clear());

  it('writes unsaved edits to localStorage synchronously on pagehide', () => {
    const a = startAutosave(memKV());
    add();
    window.dispatchEvent(new Event('pagehide'));
    const p = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as { design: string };
    expect(p.design).toBe(serializeDesign(useEditor.getState().doc));
    a.stop();
  });

  it('writes nothing when nothing changed since the last save', async () => {
    const a = startAutosave(memKV());
    add();
    await a.flush();
    localStorage.removeItem(PENDING_KEY);
    window.dispatchEvent(new Event('pagehide'));
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
    a.stop();
  });

  it('clears the pending copy once IndexedDB has the design', async () => {
    const a = startAutosave(memKV());
    add();
    window.dispatchEvent(new Event('pagehide'));
    await a.flush();
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
    a.stop();
  });

  it('restore takes the pending copy when it is newer than the IndexedDB one', async () => {
    const kv = memKV();
    const a = startAutosave(kv);
    add();
    await a.flush();
    a.stop();
    const saved = Number(localStorage.getItem(SAVED_AT_KEY));
    add();
    const newer = serializeDesign(useEditor.getState().doc);
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: saved + 5, design: newer }));
    resetEditor();
    expect(await restoreDesign(kv)).toBe(true);
    expect(useEditor.getState().doc.objects).toHaveLength(2);
  });

  it('restore ignores a pending copy older than the IndexedDB one', async () => {
    const kv = memKV();
    const a = startAutosave(kv);
    add();
    add();
    await a.flush();
    a.stop();
    const saved = Number(localStorage.getItem(SAVED_AT_KEY));
    localStorage.setItem(
      PENDING_KEY,
      JSON.stringify({
        t: saved - 5,
        design: serializeDesign({ ...useEditor.getState().doc, objects: [] }),
      }),
    );
    resetEditor();
    expect(await restoreDesign(kv)).toBe(true);
    expect(useEditor.getState().doc.objects).toHaveLength(2);
  });

  it('restore uses the pending copy when there is no storage', async () => {
    add();
    localStorage.setItem(
      PENDING_KEY,
      JSON.stringify({ t: 1, design: serializeDesign(useEditor.getState().doc) }),
    );
    resetEditor();
    expect(await restoreDesign(null)).toBe(true);
    expect(useEditor.getState().doc.objects).toHaveLength(1);
  });
});
