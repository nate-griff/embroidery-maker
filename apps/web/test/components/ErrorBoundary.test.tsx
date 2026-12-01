import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../src/components/ErrorBoundary';
import {
  PENDING_KEY,
  PREVIOUS_KEY,
  PREVIOUS_LS_KEY,
  startAutosave,
} from '../../src/persist/autosave';
import { setAsideStoredDesign } from '../../src/persist/recover';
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

  it('shows the plain message and a Start a new design button on a render error', () => {
    const onStartNew = vi.fn(async () => {});
    render(
      <ErrorBoundary onStartNew={onStartNew}>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(strings.crash.message);
    fireEvent.click(screen.getByRole('button', { name: strings.crash.startNew }));
    expect(onStartNew).toHaveBeenCalledOnce();
  });
});

describe('setAsideStoredDesign', () => {
  const memKV = (init: Record<string, string>) => {
    const m = new Map(Object.entries(init));
    const kv: KV = { get: async (k) => m.get(k), set: async (k, v) => void m.set(k, v) };
    return { kv, m };
  };

  it('keeps both copies: stored in IndexedDB design.previous, pending in the localStorage twin', async () => {
    const { kv, m } = memKV({ 'design.current': 'STORED' });
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 1, design: 'PENDING' }));
    await setAsideStoredDesign({ openKV: async () => kv });
    expect(m.get(PREVIOUS_KEY)).toBe('STORED');
    expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBe('PENDING');
    expect(m.get('design.current')).toBe('');
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('a corrupt pending copy does not displace the good stored design', async () => {
    const { kv, m } = memKV({ 'design.current': 'GOOD' });
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 1, design: '{corrupt' }));
    await setAsideStoredDesign({ openKV: async () => kv });
    expect(m.get(PREVIOUS_KEY)).toBe('GOOD');
    expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBe('{corrupt');
  });

  it('keeps the IndexedDB text when there is no pending copy', async () => {
    const { kv, m } = memKV({ 'design.current': 'STORED' });
    await setAsideStoredDesign({ openKV: async () => kv });
    expect(m.get(PREVIOUS_KEY)).toBe('STORED');
    expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBeNull();
  });

  it('a failed IndexedDB backup leaves design.current in place, but the pending copy is still kept', async () => {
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
    expect(localStorage.getItem(PREVIOUS_LS_KEY)).toBe('PENDING');
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('a failed localStorage backup leaves the pending copy in place', async () => {
    const { kv, m } = memKV({ 'design.current': 'STORED' });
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
    expect(m.get(PREVIOUS_KEY)).toBe('STORED'); // the stored copy is independent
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
