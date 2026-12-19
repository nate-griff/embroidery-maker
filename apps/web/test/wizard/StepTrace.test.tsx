import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normGlyph, type GlyphEntry } from '@em/engine';
import { clearSources, type PictureSource } from '../../src/state/pictureSources';
import { resetEditor, useEditor } from '../../src/state/store';
import { useWizard } from '../../src/state/wizard';
import { strings } from '../../src/strings';
import PictureWizard from '../../src/wizard/PictureWizard';

// The letter table needs a real canvas, so the test gives the wizard a synthetic one: "I" is an
// I-beam and "O" a square ring (font "caffeine_KOR").
const glyphMock = vi.hoisted(() => ({ fail: false }));
vi.mock('../../src/wizard/glyphs', () => {
  const beam = (x: number, y: number) => y < 5 || y >= 25 || (x >= 5 && x < 9);
  const ring = (x: number, y: number) => x < 6 || x >= 24 || y < 6 || y >= 24;
  const entry = (ch: string, w: number, h: number, on: (x: number, y: number) => boolean) => {
    const m = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = on(x, y) ? 1 : 0;
    const g = normGlyph(m, w, h, [0, 0, w - 1, h - 1]);
    return { font: 'caffeine_KOR', ch, bits: g.bits, aspect: g.aspect } as GlyphEntry;
  };
  return {
    buildGlyphDB: async (p: (d: number, t: number) => void) => {
      if (glyphMock.fail) throw new Error('2D canvas is not available');
      p(1, 1);
      return [entry('I', 14, 30, beam), entry('O', 30, 30, ring)];
    },
    glyphsBuilt: () => true,
  };
});

vi.mock('../../src/canvas/fonts', async (orig) => ({
  ...(await orig<typeof import('../../src/canvas/fonts')>()),
  ensureFonts: async () => true,
}));

const q = (c: ParentNode, sel: string) => c.querySelector<HTMLElement>(sel)!;
const INK: [number, number, number] = [20, 20, 20];
const PAPER: [number, number, number] = [245, 240, 230];

/** A white picture with a beam and a ring on it (they read as the word "IO"), or with `draw` as given. */
function lettersPicture(withLetters = true): PictureSource {
  const w = 120;
  const h = 60;
  const rgb = new Uint8ClampedArray(3 * w * h);
  for (let i = 0; i < w * h; i++) rgb.set(PAPER, 3 * i);
  const put = (x: number, y: number) => rgb.set(INK, 3 * (y * w + x));
  if (withLetters) {
    for (let y = 0; y < 30; y++)
      for (let x = 0; x < 14; x++) if (y < 5 || y >= 25 || (x >= 5 && x < 9)) put(10 + x, 10 + y);
    for (let y = 0; y < 30; y++)
      for (let x = 0; x < 30; x++) if (x < 6 || x >= 24 || y < 6 || y >= 24) put(28 + x, 10 + y);
  } else {
    for (let y = 0; y < 36; y++)
      for (let x = 0; x < 36; x++) if ((x - 18) ** 2 + (y - 18) ** 2 < 324) put(40 + x, 10 + y);
  }
  return {
    rgb,
    w,
    h,
    mask: new Uint8Array(w * h).fill(1),
    loop: null,
    whole: true,
    bg: null,
    bgMode: 'off',
    tighten: true,
    nColors: 2,
    simp: 1,
    ops: [],
  };
}

const start = (src: PictureSource) => {
  resetEditor();
  useWizard.setState({ mode: 'trace', editId: null, step: 4, src, pending: null });
};
const found = (c: HTMLElement) =>
  waitFor(() => expect(q(c, '#busyT').hidden).toBe(true), { timeout: 4000 });

beforeEach(() => {
  glyphMock.fail = false;
  clearSources();
  resetEditor();
});
afterEach(cleanup);

describe('step 4', () => {
  it('says "Tracing…" first, then lists the word it found with a tick', async () => {
    start(lettersPicture());
    const { container } = render(<PictureWizard />);
    expect(q(container, '#busyT').hidden).toBe(false);
    await found(container);
    expect(container.querySelectorAll('#wWords .wcard')).toHaveLength(1);
    expect(q(container, '[data-wtext="0"]')).toHaveValue('IO');
    expect((q(container, '[data-wuse="0"]') as HTMLInputElement).checked).toBe(true);
    expect(q(container, '#tDetail')).toHaveValue('6');
    expect(q(container, '#wTraceView')).toHaveAttribute('width', '700');
    expect(q(container, '#tInfo').textContent).toMatch(/shape.* and 1 line of text/);
  });

  it('un-ticking a word changes the info line to shapes only', async () => {
    start(lettersPicture());
    const { container } = render(<PictureWizard />);
    await found(container);
    const before = q(container, '#tInfo').textContent;
    fireEvent.click(q(container, '[data-wuse="0"]'));
    await waitFor(() => expect(q(container, '#tInfo').textContent).not.toBe(before));
    expect(q(container, '#tInfo').textContent).not.toMatch(/of text/);
  });

  it('Add to my design adds the shapes and the text in one undo step', async () => {
    start(lettersPicture());
    const { container } = render(<PictureWizard />);
    await found(container);
    fireEvent.click(q(container, '#wTraceAdd'));
    const s = useEditor.getState();
    const objs = s.doc.objects;
    expect(objs.some((o) => o.type === 'text' && o.text === 'IO' && o.clearUnder === 'box')).toBe(
      true,
    );
    expect(objs.some((o) => o.type === 'shape' && o.traced === true)).toBe(true);
    expect(s.modal).toBe(null);
    s.undo();
    expect(useEditor.getState().doc.objects).toHaveLength(0);
  });

  it('un-ticked, it adds only shapes', async () => {
    start(lettersPicture());
    const { container } = render(<PictureWizard />);
    await found(container);
    fireEvent.click(q(container, '[data-wuse="0"]'));
    fireEvent.click(q(container, '#wTraceAdd'));
    const objs = useEditor.getState().doc.objects;
    expect(objs.every((o) => o.type === 'shape')).toBe(true);
    expect(objs.length).toBeGreaterThan(0);
  });

  it('shows the "No letters found" line when there are none', async () => {
    start(lettersPicture(false));
    const { container } = render(<PictureWizard />);
    await found(container);
    expect(q(container, '#wWords')).toHaveTextContent(strings.wizard.noLetters);
    expect(container.querySelectorAll('#wWords .wcard')).toHaveLength(0);
    expect(q(container, '#tInfo').textContent).toMatch(/shape/);
  });

  it('says it could not look for letters when the letter table fails, not "No letters found" (#87)', async () => {
    glyphMock.fail = true;
    start(lettersPicture());
    const { container } = render(<PictureWizard />);
    await found(container);
    expect(q(container, '#wWords')).toHaveTextContent(strings.wizard.lettersFailed);
    expect(q(container, '#wWords')).not.toHaveTextContent(strings.wizard.noLetters);
    expect(useEditor.getState().doc.objects).toHaveLength(0);
    fireEvent.click(q(container, '#wTraceAdd'));
    expect(useEditor.getState().doc.objects.every((o) => o.type === 'shape')).toBe(true);
  });

  it('Back goes to step 3', async () => {
    start(lettersPicture());
    const { container } = render(<PictureWizard />);
    await found(container);
    fireEvent.click(q(container, '[data-wgo="3"]'));
    expect(useWizard.getState().step).toBe(3);
  });
});
