import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

vi.mock('../../src/canvas/textLayout', async (orig) => ({
  ...(await orig<typeof import('../../src/canvas/textLayout')>()),
  canvasMeasurer: () => ({ width: (t: string) => t.length * 50 }),
}));

const ensureFont = vi.hoisted(() => vi.fn<(id: string) => Promise<void>>());
vi.mock('../../src/canvas/fonts', async (orig) => ({
  ...(await orig<typeof import('../../src/canvas/fonts')>()),
  ensureFont,
}));

import { Toolbar } from '../../src/components/Toolbar';

afterEach(cleanup);
beforeEach(() => {
  resetEditor();
  ensureFont.mockReset();
  ensureFont.mockResolvedValue(undefined);
});

const ORDER = [
  'select',
  'picture',
  'trace',
  'text',
  'shape',
  'brush',
  'eraser',
  'templates',
  'layers',
  'bucket',
] as const;

describe('Toolbar', () => {
  it('renders the tool buttons in legacy order with their labels', () => {
    const { container } = render(<Toolbar />);
    const btns = [...container.querySelectorAll('button.tool')];
    expect(btns.map((b) => b.getAttribute('data-tool'))).toEqual([...ORDER]);
    expect(btns.map((b) => b.textContent)).toEqual(ORDER.map((t) => strings.tools[t]));
    expect(container.querySelectorAll('hr')).toHaveLength(3);
    for (const t of ['picture', 'trace', 'text', 'shape', 'templates']) {
      expect(container.querySelector(`[data-tool="${t}"]`)).toHaveClass('add');
    }
    expect(container.querySelector('[data-tool="select"]')).not.toHaveClass('add');
    expect(container.querySelectorAll('button.tool svg')).toHaveLength(ORDER.length);
  });

  it('marks the current tool', () => {
    const { container } = render(<Toolbar />);
    expect(container.querySelector('.tool.on')).toHaveAttribute('data-tool', 'select');
    fireEvent.click(screen.getByRole('button', { name: strings.tools.brush }));
    expect(useEditor.getState().tool).toBe('brush');
    expect(container.querySelectorAll('.tool.on')).toHaveLength(1);
    expect(container.querySelector('.tool.on')).toHaveAttribute('data-tool', 'brush');
  });

  it('Add words adds a text object (once the font is ready) and selects it', async () => {
    render(<Toolbar />);
    fireEvent.click(screen.getByRole('button', { name: strings.tools.text }));
    await waitFor(() => expect(useEditor.getState().doc.objects).toHaveLength(1));
    const s = useEditor.getState();
    expect(s.doc.objects).toHaveLength(1);
    expect(s.doc.objects[0]).toMatchObject({ type: 'text', text: strings.newWords });
    expect(s.sel).toBe(s.doc.objects[0]?.id);
    expect(s.tool).toBe('select');
  });

  describe('Add words with a slow font', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
    afterEach(() => vi.useRealTimers());
    const textBtn = () => screen.getByRole('button', { name: strings.tools.text });

    it('a stalled font still adds one object after the wait', async () => {
      ensureFont.mockReturnValue(new Promise<void>(() => {}));
      render(<Toolbar />);
      fireEvent.click(textBtn());
      await vi.advanceTimersByTimeAsync(1400);
      expect(useEditor.getState().doc.objects).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(200);
      expect(useEditor.getState().doc.objects).toHaveLength(1);
      // The add is over, so a later tap adds again.
      fireEvent.click(textBtn());
      await vi.advanceTimersByTimeAsync(1600);
      expect(useEditor.getState().doc.objects).toHaveLength(2);
    });

    it('taps while an add is pending are ignored', async () => {
      ensureFont.mockReturnValue(new Promise<void>(() => {}));
      render(<Toolbar />);
      fireEvent.click(textBtn());
      fireEvent.click(textBtn());
      fireEvent.click(textBtn());
      await vi.advanceTimersByTimeAsync(1600);
      expect(useEditor.getState().doc.objects).toHaveLength(1);
      expect(ensureFont).toHaveBeenCalledTimes(1);
    });

    it('a font that is ready adds at once, with no wait', async () => {
      render(<Toolbar />);
      fireEvent.click(textBtn());
      await vi.advanceTimersByTimeAsync(0);
      expect(useEditor.getState().doc.objects).toHaveLength(1);
    });

    it('adds nothing when the toolbar unmounted while waiting', async () => {
      ensureFont.mockReturnValue(new Promise<void>(() => {}));
      const { unmount } = render(<Toolbar />);
      fireEvent.click(textBtn());
      unmount();
      await vi.advanceTimersByTimeAsync(1600);
      expect(useEditor.getState().doc.objects).toHaveLength(0);
    });
  });
});
