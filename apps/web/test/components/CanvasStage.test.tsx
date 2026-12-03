import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlan } from '../../src/plan/store';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

const fns = vi.hoisted(() => ({
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  fit: vi.fn(),
  destroy: vi.fn(),
}));
vi.mock('../../src/canvas/Editor', () => ({
  Editor: class {
    busy = false;
    zoomIn = fns.zoomIn;
    zoomOut = fns.zoomOut;
    fit = fns.fit;
    destroy = fns.destroy;
  },
}));

import { CanvasStage } from '../../src/components/CanvasStage';

afterEach(cleanup);

beforeEach(() => {
  localStorage.clear();
  resetEditor();
  usePlan.setState({ key: null, status: 'idle', result: null });
  vi.clearAllMocks();
});

describe('CanvasStage', () => {
  it('renders the board, the estimate bar and the zoom bar from strings', () => {
    const { container } = render(<CanvasStage />);
    expect(container.querySelector('canvas#board')).not.toBeNull();
    // idle: the estimate bar is there but hidden
    expect(container.querySelector('.stagewrap > button.est#est')).toHaveAttribute('hidden');
    expect(screen.getByRole('button', { name: strings.zoom.outLabel })).toHaveTextContent(
      strings.zoom.out,
    );
    expect(screen.getByRole('button', { name: strings.zoom.inLabel })).toHaveTextContent(
      strings.zoom.in,
    );
  });

  it('the estimate bar opens the export screen, even while planning', () => {
    const { container } = render(<CanvasStage />);
    act(() => {
      useEditor.getState().addObject({
        type: 'shape',
        x: 0,
        y: 0,
        rot: 0,
        kind: 'heart',
        w: 40,
        h: 36,
        color: [1, 2, 3],
        filled: true,
        outline: false,
        outlineColor: [20, 20, 20],
        outlineW: 2,
      });
      usePlan.setState({ key: 'k', status: 'working', result: null });
    });
    fireEvent.click(container.querySelector('#est')!);
    expect(useEditor.getState().modal).toBe('export');
  });

  it('zoom buttons drive the editor; unmount destroys it', () => {
    const { unmount } = render(<CanvasStage />);
    fireEvent.click(screen.getByRole('button', { name: strings.zoom.inLabel }));
    fireEvent.click(screen.getByRole('button', { name: strings.zoom.outLabel }));
    fireEvent.click(screen.getByRole('button', { name: strings.zoom.fit }));
    expect([fns.zoomIn, fns.zoomOut, fns.fit].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
    unmount();
    expect(fns.destroy).toHaveBeenCalled();
  });

  it('Grid toggles the store and aria-pressed', () => {
    render(<CanvasStage />);
    const b = screen.getByRole('button', { name: strings.zoom.grid });
    expect(b).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(b);
    expect(useEditor.getState().grid).toBe(true);
    expect(b).toHaveAttribute('aria-pressed', 'true');
  });
});
