import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../src/components/ErrorBoundary';
import {
  PENDING_KEY,
  PREVIOUS_KEY,
  previousKey,
  PREVIOUS_LS_KEY,
  restoreDesign,
  SKIP_KEY,
  startAutosave,
} from '../../src/persist/autosave';
import { serializeDesign } from '../../src/doc/file';
import { dismissSetAside, useSetAside } from '../../src/persist/setAside';
import { discardStoredDesign, setAsideStoredDesign } from '../../src/persist/recover';
import type { KV } from '../../src/persist/idb';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  resetEditor();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const Boom = (): never => {
  throw new Error('render failed');
};

describe('ErrorBoundary', () => {
  it('shows its children when nothing fails', () => {
    render(
      <ErrorBoundary>
        <p>fine</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('fine')).toBeInTheDocument();
  });

  it('shows the plain message and a Start a new design button on a render error', async () => {
    const setAside = vi.fn(async () => []);
    const reload = vi.fn();
    render(
      <ErrorBoundary setAside={setAside} reload={reload}>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(strings.crash.message);
    fireEvent.click(screen.getByRole('button', { name: strings.crash.startNew }));
    expect(setAside).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it('with nowhere to keep the design, offers it as a file before starting again (#98)', async () => {
    const reload = vi.fn();
    const discard = vi.fn(async () => {});
    const saved: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:x');
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    render(
      <ErrorBoundary setAside={async () => ['A', 'B']} discard={discard} reload={reload}>
        <Boom />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole('button', { name: strings.crash.startNew }));
    await screen.findByText(strings.crash.notKept);
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: strings.crash.saveCopy }));
    expect(saved).toEqual([strings.crash.copyFile(1), strings.crash.copyFile(2)]);
    fireEvent.click(screen.getByRole('button', { name: strings.crash.startAnyway }));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(discard).toHaveBeenCalledOnce();
  });
});

describe('setAsideStoredDesign', () => {
  const memKV = (init: Record<string, string>) => {
    const m = new Map(Object.entries(init));
    const kv: KV = { get: async (k) => m.get(k), set: async (k, v) => void m.set(k, v) };
    return { kv, m };
  };

  it('keeps both copies in IndexedDB, and what was set aside before as well (#98)', async () => {
    const { kv, m } = memKV({ 'design.current': 'STORED', [PREVIOUS_KEY]: 'EARLIER' });
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 1, design: 'PENDING' }));
    await setAsideStoredDesign({ openKV: async () => kv });
    expect([0, 1, 2].map((i) => m.get(previousKey(i)))).toEqual(['STORED', 'PENDING', 'EARLIER']);
    expect(m.get('design.current')).toBe('');
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("a corrupt pending copy displaces neither the good stored design nor localStorage's copy (#98)", async () => {
    const { kv, m } = memKV({ 'design.current': 'GOOD' });
    localStorage.setItem(PREVIOUS_LS_KEY, 'KEPT BY THE BOOT GATE');
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 1, design: '{corrupt' }));
    await setAsideStoredDesign({ openKV: async () => kv });
    expect(m.get(PREVIOUS_KEY)).toBe('GOOD');
    expect(m.get(previousKey(1))).toBe('{corrupt');
    expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBe('KEPT BY THE BOOT GATE');
  });

  it('keeps the IndexedDB text when there is no pending copy', async () => {
    const { kv, m } = memKV({ 'design.current': 'STORED' });
    await setAsideStoredDesign({ openKV: async () => kv });
    expect(m.get(PREVIOUS_KEY)).toBe('STORED');
    expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBeNull();
  });

  it('a failed IndexedDB write leaves design.current in place, but both copies are still kept', async () => {
    const m = new Map([['design.current', 'STORED']]);
    const kv: KV = {
      get: async (k) => m.get(k),
      set: async () => {
        throw new Error('quota');
      },
    };
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 1, design: 'PENDING' }));
    await setAsideStoredDesign({ openKV: async () => kv });
    expect(m.get('design.current')).toBe('STORED');
    expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBe('STORED');
    expect(localStorage.getItem(`${PREVIOUS_LS_KEY}.1`)).toBe('PENDING');
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('when IndexedDB keeps neither copy, localStorage keeps both and the broken one is cleared (#98)', async () => {
    const m = new Map([['design.current', 'STORED']]);
    const kv: KV = {
      get: async (k) => m.get(k),
      set: async (k, v) => {
        if (k !== 'design.current') throw new Error('quota');
        m.set(k, v);
      },
    };
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 1, design: 'PENDING' }));
    await setAsideStoredDesign({ openKV: async () => kv });
    expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBe('STORED');
    expect(localStorage.getItem(`${PREVIOUS_LS_KEY}.1`)).toBe('PENDING');
    expect(m.get('design.current')).toBe('');
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('says which copies it could not keep (#98)', async () => {
    const m = new Map([['design.current', 'STORED']]);
    const kv: KV = {
      get: async (k) => m.get(k),
      set: async () => {
        throw new Error('quota');
      },
    };
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 1, design: 'PENDING' }));
    const full = {
      getItem: (k: string) => localStorage.getItem(k),
      removeItem: (k: string) => localStorage.removeItem(k),
      setItem: () => {
        throw new Error('full');
      },
    };
    const unkept = await setAsideStoredDesign({
      openKV: async () => kv,
      win: { localStorage: full } as unknown as Window,
    });
    expect(unkept).toEqual(['PENDING', 'STORED']);
    const { kv: ok } = memKV({ 'design.current': 'STORED' });
    expect(await setAsideStoredDesign({ openKV: async () => ok })).toEqual([]);
  });

  it('a stored design equal to the pending copy is still cleared once kept', async () => {
    const { kv, m } = memKV({ 'design.current': 'SAME' });
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 1, design: 'SAME' }));
    expect(await setAsideStoredDesign({ openKV: async () => kv })).toEqual([]);
    expect(m.get(PREVIOUS_KEY)).toBe('SAME');
    expect(m.get(previousKey(1))).toBeUndefined();
    expect(m.get('design.current')).toBe('');
  });

  it('discardStoredDesign empties the stored design and the pagehide copy', async () => {
    const { kv, m } = memKV({ 'design.current': 'STORED' });
    localStorage.setItem(PENDING_KEY, 'x');
    await discardStoredDesign({ openKV: async () => kv });
    expect(m.get('design.current')).toBe('');
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('with no room anywhere the pending copy stays in place', async () => {
    const m = new Map([['design.current', 'STORED']]);
    const kv: KV = {
      get: async (k) => m.get(k),
      set: async () => {
        throw new Error('quota');
      },
    };
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 1, design: 'PENDING' }));
    const full = {
      getItem: (k: string) => localStorage.getItem(k),
      removeItem: (k: string) => localStorage.removeItem(k),
      setItem: () => {
        throw new Error('full');
      },
    };
    await setAsideStoredDesign({
      openKV: async () => kv,
      win: { localStorage: full } as unknown as Window,
    });
    expect(localStorage.getItem(PENDING_KEY)).not.toBeNull();
    expect(m.get('design.current')).toBe('STORED');
  });

  it('with no pending copy, a stored design IndexedDB will not keep goes to localStorage and is cleared (#98)', async () => {
    const m = new Map([['design.current', 'STORED']]);
    const kv: KV = {
      get: async (k) => m.get(k),
      set: async (k, v) => {
        if (k !== 'design.current') throw new Error('quota');
        m.set(k, v);
      },
    };
    await setAsideStoredDesign({ openKV: async () => kv });
    expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBe('STORED');
    expect(m.get('design.current')).toBe('');
  });

  it('with no IndexedDB, an unreadable pending copy goes to localStorage and the twin it held moves down (#98)', async () => {
    localStorage.setItem(PREVIOUS_LS_KEY, 'GOOD TWIN');
    localStorage.setItem(PENDING_KEY, '{not an envelope');
    expect(await setAsideStoredDesign({ openKV: async () => null })).toEqual([]);
    expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBe('{not an envelope');
    expect(localStorage.getItem(`${PREVIOUS_LS_KEY}.1`)).toBe('GOOD TWIN');
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('a kept stored design whose clear fails stays current, and counts as kept (#98)', async () => {
    const m = new Map([['design.current', 'STORED']]);
    const kv: KV = {
      get: async (k) => m.get(k),
      set: async (k, v) => {
        if (k === 'design.current') throw new Error('clear failed');
        m.set(k, v);
      },
    };
    expect(await setAsideStoredDesign({ openKV: async () => kv })).toEqual([]);
    expect(m.get(PREVIOUS_KEY)).toBe('STORED');
    expect(m.get('design.current')).toBe('STORED');
  });

  // #148: it used to open the same design again on the reload, which could loop on the error screen
  const heart = () => {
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
  };
  const designText = () => {
    heart();
    const text = serializeDesign(useEditor.getState().doc);
    resetEditor();
    return text;
  };
  const stuckKV = (init: Record<string, string>) => {
    const m = new Map(Object.entries(init));
    let stuck = true;
    const kv: KV = {
      get: async (k) => m.get(k),
      set: async (k, v) => {
        if (stuck && k === 'design.current') throw new Error('clear failed');
        m.set(k, v);
      },
    };
    return { kv, m, unstick: () => (stuck = false) };
  };

  it('the reload after a clear that failed does not open that design again or announce it (#148)', async () => {
    const stored = designText();
    const { kv, m, unstick } = stuckKV({ 'design.current': stored });
    await setAsideStoredDesign({ openKV: async () => kv });
    expect(localStorage.getItem(SKIP_KEY)).not.toBeNull();
    dismissSetAside();
    expect(await restoreDesign(kv)).toBe(false);
    const a = startAutosave(kv);
    await a.flush();
    await new Promise((r) => setTimeout(r, 0));
    expect(useEditor.getState().doc.objects).toHaveLength(0);
    expect(useSetAside.getState().notice).toBeNull();
    expect(m.get(PREVIOUS_KEY)).toBe(stored);
    // the first save that replaces it removes the mark
    unstick();
    useEditor.getState().setName('Fresh');
    await a.flush();
    a.stop();
    expect(m.get('design.current')).not.toBe(stored);
    expect(localStorage.getItem(SKIP_KEY)).toBeNull();
  });

  it('"Start a new design anyway" marks a design it could not empty, so the reload starts fresh (#148)', async () => {
    const stored = designText();
    const { kv, m } = stuckKV({ 'design.current': stored });
    await discardStoredDesign({ openKV: async () => kv });
    expect(m.get('design.current')).toBe(stored);
    expect(await restoreDesign(kv)).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(useEditor.getState().doc.objects).toHaveLength(0);
    expect(useSetAside.getState().notice).toBeNull();
  });

  it('a stored design other than the marked one restores as usual and drops the mark (#148)', async () => {
    const other = designText();
    localStorage.setItem(SKIP_KEY, '1:0:0');
    const { kv } = memKV({ 'design.current': other });
    expect(await restoreDesign(kv)).toBe(true);
    expect(useEditor.getState().doc.objects).toHaveLength(1);
    expect(localStorage.getItem(SKIP_KEY)).toBeNull();
  });

  it('the reload after it starts fresh: nothing restored, nothing set aside again (#98)', async () => {
    const good = (() => {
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
    })();
    const { kv, m } = memKV({ 'design.current': good });
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 1, design: good }));
    await setAsideStoredDesign({ openKV: async () => kv });
    dismissSetAside();
    const before = new Map(m);
    expect(await restoreDesign(kv)).toBe(false);
    const a = startAutosave(kv);
    await a.flush();
    await new Promise((r) => setTimeout(r, 0));
    a.stop();
    expect(useEditor.getState().doc.objects).toHaveLength(0);
    expect(new Map(m)).toEqual(before);
    expect(m.get(PREVIOUS_KEY)).toBe(good);
    expect(useSetAside.getState().notice).toBeNull();
  });

  it('gives up on a store that never opens', async () => {
    vi.useFakeTimers();
    const p = setAsideStoredDesign({ openKV: () => new Promise<never>(() => {}), timeoutMs: 50 });
    await vi.advanceTimersByTimeAsync(60);
    await p;
    vi.useRealTimers();
  });

  it('stops autosave so a pagehide cannot write the broken design back', async () => {
    const a = startAutosave(memKV({}).kv);
    useEditor.getState().setName('Broken');
    await setAsideStoredDesign({ openKV: async () => memKV({}).kv });
    window.dispatchEvent(new Event('pagehide'));
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
    a.stop();
  });
});
