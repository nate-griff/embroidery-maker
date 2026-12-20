import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../src/components/ErrorBoundary';
import {
  PENDING_KEY,
  PREVIOUS_KEY,
  previousKey,
  PREVIOUS_LS_KEY,
  startAutosave,
} from '../../src/persist/autosave';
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
