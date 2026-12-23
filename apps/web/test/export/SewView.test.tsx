import type { Hoop, StitchPlan } from '@em/engine';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FABRIC, SewView } from '../../src/export/SewView';
import { colorName } from '../../src/components/colorName';
import { stepSize } from '../../src/export/sewPlayer';
import { strings } from '../../src/strings';
import { recordingContext } from '../canvas/recordingContext';

const hoop: Hoop = { id: 'medium', w: 100, h: 130 };

function bigPlan(n: number): StitchPlan {
  const records = Array.from({ length: n }, (_, i) => ({
    cmd: 'stitch' as const,
    x: (i % 100) * 3,
    y: Math.floor(i / 100),
  }));
  return { records, threads: [{ rgb: [10, 20, 30], name: 'x' }] };
}

let rec: ReturnType<typeof recordingContext>;
beforeEach(() => {
  rec = recordingContext({ width: () => 0 });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => rec.ctx as unknown as RenderingContext,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function manualRaf() {
  const queue = new Map<number, FrameRequestCallback>();
  let next = 1;
  return {
    raf: (cb: FrameRequestCallback) => {
      queue.set(next, cb);
      return next++;
    },
    caf: (id: number) => {
      queue.delete(id);
    },
    frame: () => {
      const [id, cb] = queue.entries().next().value!;
      queue.delete(id);
      act(() => cb(0));
    },
    pending: () => queue.size,
  };
}

const q = (c: HTMLElement, sel: string) => c.querySelector(sel) as HTMLElement;

describe('SewView', () => {
  it('renders the canvas, controls and the eight fabrics', () => {
    const { container } = render(<SewView plan={null} hoop={hoop} busy={false} />);
    const cv = q(container, 'canvas#stitchView') as HTMLCanvasElement;
    expect([cv.width, cv.height]).toEqual([760, 760]);
    expect(q(container, '#simPlay').textContent).toBe(strings.sew.play);
    expect((q(container, '#simSpeed') as HTMLSelectElement).value).toBe('18');
    expect((q(container, '#realistic') as HTMLInputElement).checked).toBe(true);
    expect(q(container, '#fabric').querySelectorAll('option')).toHaveLength(8);
    expect((q(container, '#fabric') as HTMLSelectElement).value).toBe('#8f949b');
  });

  it('shows the busy overlay only while busy', () => {
    const { container, rerender } = render(<SewView plan={null} hoop={hoop} busy />);
    expect(q(container, '.busy#busy4').textContent).toBe('Working out the stitches…');
    rerender(<SewView plan={null} hoop={hoop} busy={false} />);
    expect(q(container, '#busy4')).toBeNull();
  });

  it('draws the whole design for a new plan and says finished', () => {
    const plan = bigPlan(500);
    const { container } = render(<SewView plan={plan} hoop={hoop} busy={false} />);
    expect(rec.of('stroke').length).toBeGreaterThan(499);
    expect((q(container, '#simPos') as HTMLInputElement).value).toBe('500');
    expect(q(container, '#simInfo').textContent).toBe(strings.sew.finished);
  });

  it('play advances #simPos by stepSize per frame and shows Pause', () => {
    const plan = bigPlan(10800);
    const m = manualRaf();
    const { container } = render(
      <SewView plan={plan} hoop={hoop} busy={false} raf={m.raf} caf={m.caf} />,
    );
    fireEvent.click(q(container, '#simPlay'));
    expect(q(container, '#simPlay').textContent).toBe(strings.sew.pause);
    const pos = () => Number((q(container, '#simPos') as HTMLInputElement).value);
    expect(pos()).toBe(0);
    m.frame();
    expect(pos()).toBe(stepSize(10800, 18));
    m.frame();
    expect(pos()).toBe(2 * stepSize(10800, 18));
    expect(q(container, '#simInfo').textContent).toBe(
      strings.sew.info(1, 1, colorName([10, 20, 30]), 0),
    );
    fireEvent.click(q(container, '#simPlay'));
    expect(q(container, '#simPlay').textContent).toBe(strings.sew.play);
  });

  it('a new plan prop stops playback and shows the finished text', () => {
    const m = manualRaf();
    const { container, rerender } = render(
      <SewView plan={bigPlan(10800)} hoop={hoop} busy={false} raf={m.raf} caf={m.caf} />,
    );
    fireEvent.click(q(container, '#simPlay'));
    m.frame();
    const next = bigPlan(600);
    rerender(<SewView plan={next} hoop={hoop} busy={false} raf={m.raf} caf={m.caf} />);
    expect(q(container, '#simPlay').textContent).toBe(strings.sew.play);
    expect(q(container, '#simInfo').textContent).toBe(strings.sew.finished);
    expect((q(container, '#simPos') as HTMLInputElement).value).toBe('600');
    expect(m.pending()).toBe(0);
  });

  it('a new hoop mid-play stops playback and shows Watch it sew again', () => {
    const m = manualRaf();
    const plan = bigPlan(10800);
    const { container, rerender } = render(
      <SewView plan={plan} hoop={hoop} busy={false} raf={m.raf} caf={m.caf} />,
    );
    fireEvent.click(q(container, '#simPlay'));
    m.frame();
    expect(q(container, '#simPlay').textContent).toBe(strings.sew.pause);
    rerender(
      <SewView
        plan={plan}
        hoop={{ id: 'maxi', w: 130, h: 180 }}
        busy={false}
        raf={m.raf}
        caf={m.caf}
      />,
    );
    expect(q(container, '#simPlay').textContent).toBe(strings.sew.play);
    expect(q(container, '#simInfo').textContent).toBe(strings.sew.finished);
    expect((q(container, '#simPos') as HTMLInputElement).value).toBe('10800');
  });

  it('Pause, a new plan and closing the screen each cancel the waiting frame', () => {
    const m = manualRaf();
    const plan = bigPlan(10800);
    const { container, rerender, unmount } = render(
      <SewView plan={plan} hoop={hoop} busy={false} raf={m.raf} caf={m.caf} />,
    );
    fireEvent.click(q(container, '#simPlay'));
    m.frame();
    expect(m.pending()).toBe(1);
    fireEvent.click(q(container, '#simPlay'));
    expect(m.pending()).toBe(0);

    fireEvent.click(q(container, '#simPlay'));
    expect(m.pending()).toBe(1);
    rerender(<SewView plan={bigPlan(600)} hoop={hoop} busy={false} raf={m.raf} caf={m.caf} />);
    expect(m.pending()).toBe(0);

    fireEvent.click(q(container, '#simPlay'));
    expect(m.pending()).toBe(1);
    unmount();
    expect(m.pending()).toBe(0);
  });

  it('clears the picture when the plan goes away', () => {
    const { rerender } = render(<SewView plan={bigPlan(500)} hoop={hoop} busy={false} />);
    expect(rec.of('clearRect')).toHaveLength(0);
    rerender(<SewView plan={null} hoop={hoop} busy />);
    expect(rec.of('clearRect')).toHaveLength(1);
  });

  it('dragging the range back resets and redraws to that point', () => {
    const { container } = render(<SewView plan={bigPlan(500)} hoop={hoop} busy={false} />);
    const before = rec.of('stroke').length;
    fireEvent.change(q(container, '#simPos'), { target: { value: '100' } });
    expect((q(container, '#simPos') as HTMLInputElement).value).toBe('100');
    expect(rec.of('fillRect').length).toBe(2); // initial reset + scrub reset
    expect(rec.of('stroke').length - before).toBeLessThan(before);
  });

  it('tells onFabric the picked fabric colour and redraws on the fabric it is given (#95)', () => {
    const onFabric = vi.fn();
    const plan = bigPlan(500);
    const { container, rerender } = render(
      <SewView plan={plan} hoop={hoop} busy={false} onFabric={onFabric} />,
    );
    const select = q(container, '#fabric') as HTMLSelectElement;
    expect(select.value).toBe(DEFAULT_FABRIC);
    const css = strings.sew.fabrics[3][0];
    fireEvent.change(select, { target: { value: css } });
    expect(onFabric).toHaveBeenCalledExactlyOnceWith(css);
    // the fabric is the caller's (the export screen holds it for the thread list): one place
    const from = rec.calls.length;
    rerender(<SewView plan={plan} hoop={hoop} busy={false} fabric={css} onFabric={onFabric} />);
    expect(select.value).toBe(css);
    const hoopFill = rec.calls.slice(from).find((c) => c.op === 'fill');
    expect(hoopFill?.state.fillStyle).toBe(css);
  });
});
