import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
