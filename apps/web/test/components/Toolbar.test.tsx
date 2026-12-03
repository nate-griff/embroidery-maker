import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetFontsForTest } from '../../src/canvas/fonts';
import { resetEditor, useEditor } from '../../src/state/store';
import { canvasMeasurer } from '../../src/canvas/textLayout';
import { inkFont } from '../../src/canvas/fonts';
import type { TextObject } from '../../src/doc/model';
import { strings } from '../../src/strings';

vi.mock('../../src/canvas/textLayout', async (orig) => ({
  ...(await orig<typeof import('../../src/canvas/textLayout')>()),
  canvasMeasurer: () => ({ width: (t: string) => t.length * 50 }),
}));

const ensureFont = vi.hoisted(() => vi.fn<(id: string) => Promise<void>>());
const realEnsure = vi.hoisted(() => ({
  fn: (() => Promise.resolve()) as (id: string) => Promise<void>,
}));
vi.mock('../../src/canvas/fonts', async (orig) => {
  const m = await orig<typeof import('../../src/canvas/fonts')>();
  realEnsure.fn = m.ensureFont;
  return { ...m, ensureFont };
});

const failFonts = vi.hoisted(() => new Set<string>());
vi.mock('../../src/fonts/load', async (orig) =>
  (await import('../templates/fontsFromDisk')).diskFonts(
    await orig<typeof import('../../src/fonts/load')>(),
    failFonts,
  ),
);

import { newText } from '../../src/canvas/objects';
import { hoopById } from '../../src/doc/model';
import { objBox } from '../../src/canvas/geometry';
import { Toolbar } from '../../src/components/Toolbar';

afterEach(cleanup);
beforeEach(() => {
  failFonts.clear();
  resetFontsForTest(); // every test starts with no font loaded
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

  describe('Add words and the Caffeine preload', () => {
    const textBtn = () => screen.getByRole('button', { name: strings.tools.text });
    const added = () => useEditor.getState().doc.objects[0] as TextObject;

    it('waits for the preload, then adds Caffeine words fitted with real letters', async () => {
      expect(inkFont('caffeine_KOR')).toBeUndefined();
      let done!: () => void;
      ensureFont.mockImplementation(
        (id) =>
          new Promise<void>((resolve) => {
            done = () => void realEnsure.fn(id).then(() => resolve());
          }),
      );
      render(<Toolbar />);
      fireEvent.click(textBtn());
      await new Promise((r) => setTimeout(r, 30));
      expect(useEditor.getState().doc.objects).toHaveLength(0);
      expect(ensureFont).toHaveBeenCalledWith('caffeine_KOR');
      done();
      await waitFor(() => expect(useEditor.getState().doc.objects).toHaveLength(1));
      const o = added();
      expect(o.font).toBe('caffeine_KOR');
      expect(inkFont('caffeine_KOR')).toBeDefined();
      expect(objBox(o, canvasMeasurer()).w).toBeLessThanOrEqual(85);
      cleanup();
      resetEditor();
      // Same size when the font was already loaded before the tap.
      ensureFont.mockImplementation((id) => realEnsure.fn(id));
      render(<Toolbar />);
      fireEvent.click(textBtn());
      await waitFor(() => expect(useEditor.getState().doc.objects).toHaveLength(1));
      expect(added().size).toBe(o.size);
    });

    it('a failed preload still adds the words, in the fallback box', async () => {
      failFonts.add('caffeine_KOR');
      ensureFont.mockImplementation((id) => realEnsure.fn(id));
      render(<Toolbar />);
      fireEvent.click(textBtn());
      await waitFor(() => expect(useEditor.getState().doc.objects).toHaveLength(1));
      expect(inkFont('caffeine_KOR')).toBeUndefined();
      const o = added();
      expect(o).toMatchObject({ type: 'text', font: 'caffeine_KOR' });
      // Unloaded: sized by the text measurer (50 per char), not by real letters.
      expect(o.size).toBeLessThan(20);
      expect(o.size).toBe(newText(hoopById('medium'), [0, 0, 0], canvasMeasurer()).size);
    });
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
