import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializeDesign } from '../../src/doc/file';
import { openKV, type KV } from '../../src/persist/idb';
import {
  PENDING_KEY,
  keepAside,
  PREVIOUS_KEY,
  previousKey,
  PREVIOUS_LS_KEY,
  restoreDesign,
  restoreSetAside,
  SAVED_AT_KEY,
  startAutosave,
} from '../../src/persist/autosave';
import { dismissSetAside, useSetAside } from '../../src/persist/setAside';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

let n = 0;
const freshKV = () => openKV(`test-db-${++n}`);
const add = () =>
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

  it('a failed save stays unsaved, so pagehide writes it again (#98)', async () => {
    const inner = memKV();
    let fail = true;
    const writes: string[] = [];
    const kv: KV = {
      get: (k) => inner.get(k),
      set: async (k, v) => {
        if (fail) throw new Error('quota');
        writes.push(v);
        await inner.set(k, v);
      },
    };
    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(701);
    expect(useEditor.getState().saveFailed).toBe(true);
    fail = false;
    // no new edit: the hide flush alone retries the one that failed
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(0);
    expect(writes).toEqual([serializeDesign(useEditor.getState().doc)]);
    expect(useEditor.getState().saveFailed).toBe(false);
    a.stop();
  });

  it('a flush during a write waits for it, then writes the newer design (#98)', async () => {
    let finish: () => void = () => {};
    const writes: string[] = [];
    const kv: KV = {
      get: async () => undefined,
      set: (_k, v) =>
        new Promise<void>((r) => {
          writes.push(v);
          finish = r;
        }),
    };
    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(701);
    expect(writes).toHaveLength(1); // the first write is still running
    useEditor.getState().setName('Later');
    const done = a.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(writes).toHaveLength(1); // the second waits its turn
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(writes).toHaveLength(2);
    expect(JSON.parse(writes[1]!).name).toBe('Later');
    finish();
    await done;
    a.stop();
  });

  it('stop during a write lets it finish and writes nothing after, even on pagehide (#98)', async () => {
    localStorage.clear();
    let finish: () => void = () => {};
    const writes: string[] = [];
    const kv: KV = {
      get: async () => undefined,
      set: (_k, v) =>
        new Promise<void>((r) => {
          writes.push(v);
          finish = r;
        }),
    };
    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(701);
    a.stop();
    useEditor.getState().setName('After stop');
    window.dispatchEvent(new Event('pagehide'));
    finish();
    await vi.advanceTimersByTimeAsync(2000);
    expect(writes).toHaveLength(1);
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('a stored-design read that rejects still releases held writes (#98)', async () => {
    const writes: string[] = [];
    const kv: KV = {
      get: () => Promise.reject(new Error('read failed')),
      set: async (k) => void writes.push(k),
    };
    expect(await restoreDesign(kv)).toBe(false);
    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(701);
    expect(writes).toEqual(['design.current']);
    expect(useEditor.getState().saveFailed).toBe(false);
    a.stop();
  });

  it('shows the save warning while a write is held on a slow read, and clears it after the write', async () => {
    let release: (v: string | undefined) => void = () => {};
    const writes: string[] = [];
    const kv: KV = {
      get: () => new Promise<string | undefined>((r) => (release = r)),
      set: async (k) => void writes.push(k),
    };
    void restoreDesign(kv);
    const a = startAutosave(kv, { holdWarnMs: 3000 });
    useEditor.getState().setName('Held');
    await vi.advanceTimersByTimeAsync(700 + 2999);
    expect(useEditor.getState().saveFailed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(useEditor.getState().saveFailed).toBe(true);
    release(undefined);
    await vi.advanceTimersByTimeAsync(10);
    expect(writes).toEqual(['design.current']);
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

  it('restores a v1 design stored by an older build, and the next autosave writes v 4', async () => {
    const v1 = JSON.stringify({
      app: 'embroidery-maker',
      v: 1,
      name: 'Old build',
      objects: [
        {
          id: 1,
          type: 'shape',
          kind: 'heart',
          x: 0,
          y: 0,
          rot: 0,
          flip: false,
          w: 40,
          h: 36,
          color: [1, 2, 3],
          filled: true,
          outline: false,
          outlineColor: [20, 20, 20],
          outlineW: 2,
        },
      ],
    });
    const { kv, sets } = spyKV(memKV());
    await kv.set('design.current', v1);
    sets.length = 0;
    expect(await restoreDesign(kv)).toBe(true);
    expect(useEditor.getState().doc.name).toBe('Old build');
    const a = startAutosave(kv);
    useEditor.getState().setName('Old build 2');
    await vi.advanceTimersByTimeAsync(800);
    const written = sets.at(-1)!;
    expect((JSON.parse(written) as { v: number }).v).toBe(4);
    a.stop();
  });

  it('a well-formed legacy file restores whole, and what autosave writes restores the same (#98)', async () => {
    const fixture = readFileSync(join(process.cwd(), 'test/fixtures/legacy-design.json'), 'utf8');
    const { kv, sets } = spyKV(memKV());
    await kv.set('design.current', fixture);
    sets.length = 0;
    expect(await restoreDesign(kv)).toBe(true);
    const first = structuredClone(useEditor.getState().doc);
    expect(first.objects.map((o) => o.type)).toEqual(
      (JSON.parse(fixture) as { objects: { type: string }[] }).objects.map((o) => o.type),
    );
    const a = startAutosave(kv);
    useEditor.getState().setName(first.name + ' 2');
    await vi.advanceTimersByTimeAsync(800);
    a.stop();
    expect((JSON.parse(sets.at(-1)!) as { v: number }).v).toBe(4);
    resetEditor();
    expect(await restoreDesign(kv)).toBe(true);
    expect(useEditor.getState().doc).toEqual({ ...first, name: first.name + ' 2' });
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

  it('closes its connection when another tab asks for a newer schema version', async () => {
    const name = `test-db-${++n}`;
    await openKV(name);
    const upgraded = await new Promise<boolean>((resolve) => {
      const req = indexedDB.open(name, 2);
      req.onsuccess = () => {
        req.result.close();
        resolve(true);
      };
      req.onerror = () => resolve(false);
    });
    expect(upgraded).toBe(true);
  }, 1500);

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

describe('restore safety: a stored design the user never saw is never overwritten', () => {
  beforeEach(() => localStorage.clear());

  const designText = (n: number) => {
    resetEditor();
    for (let i = 0; i < n; i++) add();
    const text = serializeDesign(useEditor.getState().doc);
    resetEditor();
    return text;
  };
  const logKV = (init: Record<string, string> = {}) => {
    const m = new Map(Object.entries(init));
    const log: [string, string][] = [];
    const kv: KV = {
      get: async (k) => m.get(k),
      set: async (k, v) => {
        log.push([k, v]);
        m.set(k, v);
      },
    };
    return { kv, log, m };
  };

  it('a hung get still restores a good pending copy, and the late IDB text is set aside first', async () => {
    const pendingText = designText(2);
    const idbText = designText(1);
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 5, design: pendingText }));
    const { kv, log } = logKV();
    let release: (v: string) => void = () => {};
    kv.get = (k) =>
      k === 'design.current'
        ? new Promise<string>((r) => (release = r))
        : Promise.resolve(undefined);
    expect(await restoreDesign(kv)).toBe(true);
    expect(useEditor.getState().doc.objects).toHaveLength(2);

    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(2000);
    expect(log).toHaveLength(0); // writes are held while the get is pending
    release(idbText);
    await vi.advanceTimersByTimeAsync(10);
    await a.flush();
    const keys = log.map(([k]) => k);
    expect(log[0]).toEqual([PREVIOUS_KEY, idbText]);
    expect(keys).toContain('design.current');
    expect(keys.indexOf(PREVIOUS_KEY)).toBeLessThan(keys.indexOf('design.current'));
    a.stop();
  });

  it('persists a design restored from the pending copy and clears the pending copy', async () => {
    const pendingText = designText(2);
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 5, design: pendingText }));
    const { kv, m } = logKV({ 'design.current': designText(1) });
    expect(await restoreDesign(kv)).toBe(true);
    const a = startAutosave(kv);
    await a.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.get('design.current')).toBe(pendingText);
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
    a.stop();
  });

  it('the gate clears the pending copy by its own time, so a newer one written meanwhile survives', async () => {
    const pendingText = designText(2);
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 5, design: pendingText }));
    const { kv, m } = logKV();
    let release: (v: string | undefined) => void = () => {};
    kv.get = () => new Promise<string | undefined>((r) => (release = r));
    expect(await restoreDesign(kv)).toBe(true);
    // Edits after the restore, hidden while writes are held, leave a newer pending copy.
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 10, design: designText(3) }));
    release(undefined);
    await vi.advanceTimersByTimeAsync(10);
    expect(m.get('design.current')).toBe(pendingText); // the restored copy was persisted
    expect(JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null')).toMatchObject({ t: 10 });
    expect(localStorage.getItem(SAVED_AT_KEY)).toBe('5');
  });

  it('with no savedAt and both copies present, pending wins and the IDB text is kept as previous', async () => {
    const pendingText = designText(2);
    const idbText = designText(1);
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 5, design: pendingText }));
    const { kv, m } = logKV({ 'design.current': idbText });
    expect(await restoreDesign(kv)).toBe(true);
    expect(useEditor.getState().doc.objects).toHaveLength(2);
    await startAutosave(kv).flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.get(PREVIOUS_KEY)).toBe(idbText);
  });

  it('a corrupt pending copy falls back to the IDB text', async () => {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 5, design: '{not json' }));
    const { kv, log } = logKV({ 'design.current': designText(1) });
    expect(await restoreDesign(kv)).toBe(true);
    expect(useEditor.getState().doc.objects).toHaveLength(1);
    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(800);
    expect(log.some(([k]) => k === PREVIOUS_KEY)).toBe(false);
    a.stop();
  });

  it('an invalid object in the IDB text restores nothing, and the text is kept before any save', async () => {
    const bad = JSON.stringify({
      app: 'embroidery-maker',
      v: 1,
      objects: [{ type: 'shape', x: 'oops' }],
    });
    const { kv, log } = logKV({ 'design.current': bad });
    expect(await restoreDesign(kv)).toBe(false);
    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(800);
    expect(log[0]).toEqual([PREVIOUS_KEY, bad]);
    expect(log[1]?.[0]).toBe('design.current');
    a.stop();
  });

  it('when IndexedDB will not take the backup it goes to localStorage', async () => {
    const bad = '{not json';
    const kv: KV = {
      get: async (k) => (k === 'design.current' ? bad : undefined),
      set: async (k) => {
        if (k === PREVIOUS_KEY) throw new Error('quota');
      },
    };
    expect(await restoreDesign(kv)).toBe(false);
    await startAutosave(kv).flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBe(bad);
  });

  it('a second set-aside design moves the first down instead of replacing it (#98)', async () => {
    const { kv, m } = logKV({ [PREVIOUS_KEY]: 'FIRST' });
    await keepAside(kv, 'SECOND');
    await keepAside(kv, 'THIRD');
    expect([0, 1, 2].map((i) => m.get(previousKey(i)))).toEqual(['THIRD', 'SECOND', 'FIRST']);
    // the oldest goes once all three are full; a copy already kept is not kept twice
    await keepAside(kv, 'FOURTH');
    await keepAside(kv, 'FOURTH');
    expect([0, 1, 2].map((i) => m.get(previousKey(i)))).toEqual(['FOURTH', 'THIRD', 'SECOND']);
    await keepAside(kv, 'SECOND');
    expect([0, 1, 2].map((i) => m.get(previousKey(i)))).toEqual(['SECOND', 'FOURTH', 'THIRD']);
  });

  it('the boot gate sets a stored design aside without losing the one set aside before (#98)', async () => {
    const { kv, m } = logKV({ 'design.current': '{corrupt', [PREVIOUS_KEY]: 'EARLIER' });
    expect(await restoreDesign(kv)).toBe(false);
    await startAutosave(kv).flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.get(PREVIOUS_KEY)).toBe('{corrupt');
    expect(m.get(previousKey(1))).toBe('EARLIER');
  });

  it('set-aside slots that cannot be read send the copy to localStorage, not over them', async () => {
    const { kv, log } = logKV();
    kv.get = () => new Promise<never>(() => {});
    const p = keepAside(kv, 'TEXT', 50);
    const failed = expect(p).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(60);
    await failed;
    expect(log).toEqual([]);
  });

  it('a normal restore writes no backup', async () => {
    const { kv, log } = logKV({ 'design.current': designText(2) });
    expect(await restoreDesign(kv)).toBe(true);
    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(800);
    expect(log.map(([k]) => k)).toEqual(['design.current']);
    expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBeNull();
    a.stop();
  });

  it('an empty stored design is not worth a backup', async () => {
    const { kv, log } = logKV({ 'design.current': serializeDesign(useEditor.getState().doc) });
    expect(await restoreDesign(kv)).toBe(false);
    const a = startAutosave(kv);
    add();
    await vi.advanceTimersByTimeAsync(800);
    expect(log.map(([k]) => k)).toEqual(['design.current']);
    a.stop();
  });

  describe('telling the person and bringing it back (#126)', () => {
    beforeEach(() => dismissSetAside());

    it('a design kept aside because the board was already in use shows a notice and restores', async () => {
      const stored = designText(2);
      const { kv, m } = logKV({ 'design.current': stored });
      add(); // the board is in use before storage answered (boot's late-storage case)
      expect(await restoreDesign(kv, () => true)).toBe(false);
      const a = startAutosave(kv);
      await a.flush();
      await vi.advanceTimersByTimeAsync(0);
      expect(useSetAside.getState().notice).toMatchObject({ text: stored, readable: true });
      const before = serializeDesign(useEditor.getState().doc);

      expect(await restoreSetAside()).toBe(true);
      expect(useEditor.getState().doc.objects).toHaveLength(2);
      expect(useSetAside.getState().notice).toBeNull();
      expect(useEditor.getState().toast?.text).toBe(strings.setAside.restored);
      // what was on the board went into the ring first, and Undo brings it back too
      expect(m.get(PREVIOUS_KEY)).toBe(before);
      expect(m.get(previousKey(1))).toBe(stored);
      useEditor.getState().undo();
      expect(useEditor.getState().doc.objects).toHaveLength(1);
      a.stop();
    });

    it('a corrupt stored design shows a notice that can only save a copy', async () => {
      const { kv } = logKV({ 'design.current': '{corrupt' });
      expect(await restoreDesign(kv)).toBe(false);
      await startAutosave(kv).flush();
      await vi.advanceTimersByTimeAsync(0);
      expect(useSetAside.getState().notice).toMatchObject({ text: '{corrupt', readable: false });
      expect(await restoreSetAside()).toBe(false);
    });

    it('an older copy behind a newer pagehide copy is kept quietly', async () => {
      localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 5, design: designText(2) }));
      const { kv } = logKV({ 'design.current': designText(1) });
      expect(await restoreDesign(kv)).toBe(true);
      await startAutosave(kv).flush();
      await vi.advanceTimersByTimeAsync(0);
      expect(useSetAside.getState().notice).toBeNull();
    });

    it('a copy no store could keep is told about, even an older one behind a pagehide copy (#98)', async () => {
      localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 5, design: designText(2) }));
      const older = designText(1);
      const { kv } = logKV({ 'design.current': older });
      const set = kv.set;
      kv.set = async (k, v) => {
        if (k.startsWith(PREVIOUS_KEY)) throw new Error('quota');
        await set(k, v);
      };
      // a window whose localStorage takes everything but a set-aside copy
      const win = {
        localStorage: {
          getItem: (k: string) => localStorage.getItem(k),
          removeItem: (k: string) => localStorage.removeItem(k),
          setItem: (k: string, v: string) => {
            if (k.startsWith(PREVIOUS_LS_KEY)) throw new Error('full');
            localStorage.setItem(k, v);
          },
        },
      } as unknown as Window;
      expect(await restoreDesign(kv, () => false, win)).toBe(true);
      await startAutosave(kv).flush();
      await vi.advanceTimersByTimeAsync(0);
      expect(useSetAside.getState().notice).toMatchObject({
        text: older,
        readable: true,
        kept: false,
      });
      expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBeNull();
    });

    it('a normal restore shows no notice', async () => {
      const { kv } = logKV({ 'design.current': designText(2) });
      expect(await restoreDesign(kv)).toBe(true);
      await startAutosave(kv).flush();
      await vi.advanceTimersByTimeAsync(0);
      expect(useSetAside.getState().notice).toBeNull();
    });
  });
});
