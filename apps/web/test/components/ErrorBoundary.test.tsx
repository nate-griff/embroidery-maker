import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../src/components/ErrorBoundary';
import { PENDING_KEY, PREVIOUS_KEY, startAutosave } from '../../src/persist/autosave';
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

  it('copies the stored design to design.previous before emptying the current slot', async () => {
    const { kv, m } = memKV({ 'design.current': 'STORED' });
    localStorage.setItem(PENDING_KEY, JSON.stringify({ t: 1, design: 'NEWER' }));
    await setAsideStoredDesign({ openKV: async () => kv });
    expect(m.get(PREVIOUS_KEY)).toBe('NEWER'); // the pagehide copy is the freshest
    expect(m.get('design.current')).toBe('');
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('keeps the IndexedDB text when there is no pending copy', async () => {
    const { kv, m } = memKV({ 'design.current': 'STORED' });
    await setAsideStoredDesign({ openKV: async () => kv });
    expect(m.get(PREVIOUS_KEY)).toBe('STORED');
  });

  it('changes nothing when the copy cannot be kept anywhere', async () => {
    const m = new Map([['design.current', 'STORED']]);
    const kv: KV = {
      get: async (k) => m.get(k),
      set: async () => {
        throw new Error('quota');
      },
    };
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    await setAsideStoredDesign({ openKV: async () => kv });
    set.mockRestore();
    expect(m.get('design.current')).toBe('STORED');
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
