import type { PlanResult } from '@em/engine';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const retry = vi.hoisted(() => vi.fn());
vi.mock('../../src/plan/store', async (orig) => ({
  ...(await orig<typeof import('../../src/plan/store')>()),
  retryPlan: retry,
}));

import { EstimateBar } from '../../src/components/EstimateBar';
import { usePlan } from '../../src/plan/store';
import { strings } from '../../src/strings';

afterEach(cleanup);
beforeEach(() => {
  retry.mockClear();
  usePlan.setState({ key: null, status: 'idle', result: null });
});

const result = (over: { stitches?: number; warnings?: { code: string }[] } = {}) =>
  ({
    stats: {
      stitches: over.stitches ?? 1234,
      minutes: 13,
      colors: 2,
      threads: [
        { rgb: [0, 0, 0], stitches: 600, lengthMM: 2000 },
        { rgb: [9, 9, 9], stitches: 634, lengthMM: 1000 },
      ],
    },
    warnings: over.warnings ?? [],
  }) as unknown as PlanResult;

function mount(width: number, onOpenExport = vi.fn()) {
  const r = render(
    <div className="stagewrap">
      <EstimateBar onOpenExport={onOpenExport} />
    </div>,
  );
  const wrap = r.container.querySelector('.stagewrap') as HTMLElement;
  Object.defineProperty(wrap, 'clientWidth', { configurable: true, value: width });
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  return { ...r, est: r.container.querySelector('#est') as HTMLElement, onOpenExport };
}

const ready = (r: PlanResult) =>
  act(() => usePlan.setState({ key: 'k', status: 'ready', result: r }));

describe('EstimateBar', () => {
  it('is hidden when idle', () => {
    expect(mount(800).est).toHaveAttribute('hidden');
  });

  it('is hidden when ready without a result, rather than an empty button', () => {
    const { est } = mount(800);
    act(() => usePlan.setState({ key: 'k', status: 'ready', result: null }));
    expect(est).toHaveAttribute('hidden');
  });

  it('goes narrow when its box shrinks without a window resize', () => {
    let fire = () => {};
    class RO {
      constructor(cb: () => void) {
        fire = cb;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', RO);
    try {
      const { est, container } = mount(800);
      ready(result());
      expect(est).toHaveTextContent('yd thread');
      const wrap = container.querySelector('.stagewrap') as HTMLElement;
      Object.defineProperty(wrap, 'clientWidth', { configurable: true, value: 400 });
      act(() => fire());
      expect(est).not.toHaveTextContent('yd thread');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('says it is working', () => {
    const { est } = mount(800);
    act(() => usePlan.setState({ key: 'k', status: 'working', result: null }));
    expect(est).not.toHaveAttribute('hidden');
    expect(est).toHaveTextContent(strings.est.working);
    expect(est.querySelector('.dim')).not.toBeNull();
  });

  it('reads the line for a ready plan', () => {
    const { est } = mount(800);
    ready(result());
    expect(est.textContent).toBe(strings.est.line(13, 1234, 2, 5));
    expect(est.querySelector('b')).toHaveTextContent('About 13 min');
    expect(est.querySelector('.bad')).toBeNull();
  });

  it('says nothing is inside the hoop for a ready plan with no stitches', () => {
    const { est } = mount(800);
    ready(result({ stitches: 0 }));
    expect(est).toHaveTextContent(strings.est.nothing);
  });

  it('says some items could not be stitched for a ready plan with no stitches and an item warning', () => {
    const { est } = mount(800);
    ready(result({ stitches: 0, warnings: [{ code: 'font-unavailable', objectId: 1 } as never] }));
    expect(est).toHaveTextContent(strings.est.notStitched);
    expect(est).not.toHaveTextContent(strings.est.nothing);
  });

  it('says nothing is inside the hoop when an item only has a note that still sews (#71)', () => {
    const { est } = mount(800);
    ready(
      result({
        stitches: 0,
        warnings: [{ code: 'scale-below-min', objectId: 1, scale: 0.5, minScale: 0.8 } as never],
      }),
    );
    expect(est).toHaveTextContent(strings.est.nothing);
    expect(est).not.toHaveTextContent(strings.est.notStitched);
  });

  it('flags outside-hoop and dense spots in .bad', () => {
    const { est } = mount(800);
    ready(result({ warnings: [{ code: 'outside-hoop' }, { code: 'dense-spots' }] }));
    const bad = [...est.querySelectorAll('.bad')].map((e) => e.textContent);
    expect(bad).toEqual([strings.est.outside(false), strings.est.dense]);
  });

  it('is short and leaves out yards when the stage is under 520 px', () => {
    const { est } = mount(400);
    ready(result({ warnings: [{ code: 'outside-hoop' }] }));
    expect(est.textContent).toContain(strings.est.line(13, 1234, 2, null));
    expect(est.textContent).not.toContain('yd');
    expect(est.querySelector('.bad')).toHaveTextContent(strings.est.outside(true));
  });

  it('follows a resize', () => {
    const { est, container } = mount(800);
    ready(result());
    expect(est.textContent).toContain('yd thread');
    const wrap = container.querySelector('.stagewrap') as HTMLElement;
    Object.defineProperty(wrap, 'clientWidth', { configurable: true, value: 300 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(est.textContent).not.toContain('yd thread');
  });

  it('opens the export screen when ready is clicked', () => {
    const { est, onOpenExport } = mount(800);
    ready(result());
    fireEvent.click(est);
    expect(onOpenExport).toHaveBeenCalledTimes(1);
    expect(retry).not.toHaveBeenCalled();
  });

  it('shows the failure and retries on click', () => {
    const { est, onOpenExport } = mount(800);
    act(() => usePlan.setState({ key: 'k', status: 'error', result: null }));
    expect(est).toHaveTextContent(strings.est.failed);
    fireEvent.click(est);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(onOpenExport).not.toHaveBeenCalled();
  });
});
