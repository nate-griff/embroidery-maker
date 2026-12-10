import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { st, textObj } from '../panels/helpers';
import { FontPicker } from '../../src/components/FontPicker';
import { pickerSections } from '../../src/fonts/catalog';
import { previewUrl } from '../../src/fonts/preview';
import { TextPanel } from '../../src/panels/TextPanel';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

vi.mock('../../src/fonts/load', async (orig) => {
  const { diskFonts } = await import('../templates/fontsFromDisk');
  return diskFonts(await orig(), new Set(['violin_serif']));
});

// No shipped font carries the personal-use tag yet, so one stands in for it.
vi.mock('../../src/fonts/catalog', async (orig) => {
  const m = await orig<typeof import('../../src/fonts/catalog')>();
  return {
    ...m,
    pickerSections: (cat: Parameters<typeof m.pickerSections>[0]) =>
      m.pickerSections(cat).map((s) => ({
        ...s,
        fonts: s.fonts.map((f) => (f.id === 'amitaclo' ? { ...f, personalUse: true } : f)),
      })),
  };
});

afterEach(cleanup);
beforeEach(() => resetEditor());

const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const font = (id: number) => (st().doc.objects.find((o) => o.id === id) as { font: string }).font;

const setup = (over = {}) => {
  const id = st().addObject(textObj({ font: 'caffeine_KOR', text: 'Hello', ...over }));
  render(
    <>
      <TextPanel id={id} />
      <FontPicker />
    </>,
  );
  return id;
};

describe('the Text panel letter-style row', () => {
  it('shows the current font by label with the count of styles', () => {
    setup();
    const btn = q('button.fontpick')!;
    expect(btn.querySelector('img')).toHaveAttribute('alt', 'Caffeine KOR');
    const n = pickerSections('all').reduce((a, s) => a + s.fonts.length, 0);
    expect(btn.querySelector('small')).toHaveTextContent(strings.fonts.count(n));
    expect(btn.querySelector('img')).toHaveAttribute('src', previewUrl('caffeine_KOR'));
    expect(screen.getByText(strings.text.letterStyle).tagName).toBe('H4');
  });

  it('shows a legacy font in its own face, and the thin warning for a best-large font', () => {
    setup({ font: 'fredoka' });
    expect(q('button.fontpick span')).toHaveTextContent('Fredoka');
    const thin = pickerSections('all')
      .flatMap((s) => s.fonts)
      .find((f) => f.bestLarge)!;
    cleanup();
    resetEditor();
    setup({ font: thin.id });
    expect(q('p.warnline')?.textContent).toContain(strings.fonts.thin);
  });
});

describe('FontPicker', () => {
  it('opens on Sews best for a Sews best font, with a group per kind and the current one on', () => {
    setup();
    expect(q('#fontsModal')).toBeNull();
    fireEvent.click(q('button.fontpick')!);
    expect(q('#fontsModal h2')).toHaveTextContent(strings.fonts.title);
    expect(q('#fcats button.on')).toHaveAttribute('data-fcat', 'best');
    const heads = [...document.querySelectorAll('#flist h4.fhead')].map((h) => h.textContent);
    expect(heads[0]).toBe(strings.fonts.groups['bold-sans']);
    expect(q('[data-pickfont="caffeine_KOR"]')).toHaveClass('on');
    const img = q('[data-pickfont="caffeine_KOR"] img.fprev')!;
    expect(img).toHaveAttribute('src', previewUrl('caffeine_KOR'));
    expect(img).toHaveAttribute('alt', 'Caffeine KOR');
  });

  it('opens on All for a legacy font and shows the words as the preview', () => {
    setup({ font: 'fredoka', text: 'Hello there' });
    fireEvent.click(q('button.fontpick')!);
    expect(q('#fcats button.on')).toHaveAttribute('data-fcat', 'all');
    expect(q('[data-pickfont="fredoka"] .fprev')).toHaveTextContent('Hello there');
  });

  it('the Script category shows only legacy script fonts', () => {
    setup();
    fireEvent.click(q('button.fontpick')!);
    fireEvent.click(q('[data-fcat="script"]')!);
    const ids = [...document.querySelectorAll('[data-pickfont]')].map((b) =>
      b.getAttribute('data-pickfont'),
    );
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).toEqual(pickerSections('script')[0]!.fonts.map((f) => f.id));
    expect(document.querySelector('#flist img.fprev')).toBeNull();
  });

  it('a pick applies the font in one undo step, closes, and Undo restores it', async () => {
    const id = setup();
    fireEvent.click(q('button.fontpick')!);
    fireEvent.click(q('[data-pickfont="pacificlo"]')!);
    await waitFor(() => expect(font(id)).toBe('pacificlo'));
    expect(st().modal).toBeNull();
    expect(q('#fontsModal')).toBeNull();
    act(() => st().undo());
    expect(font(id)).toBe('caffeine_KOR');
  });

  it('a font that will not load toasts, keeps the font and leaves the picker open', async () => {
    const id = setup();
    const before = st().version;
    fireEvent.click(q('button.fontpick')!);
    fireEvent.click(q('[data-pickfont="violin_serif"]')!);
    await waitFor(() => expect(st().toast?.text).toBe(strings.fonts.loadFailed));
    expect(font(id)).toBe('caffeine_KOR');
    expect(q('#fontsModal')).not.toBeNull();
    expect(st().version).toBe(before);
  });

  it('shows a spinner and aria-busy on the item while its letters load, then clears', async () => {
    setup();
    fireEvent.click(q('button.fontpick')!);
    const item = () => q('[data-pickfont="violin_serif"]')!;
    expect(item()).not.toHaveAttribute('aria-busy');
    fireEvent.click(item());
    expect(item()).toHaveAttribute('aria-busy', 'true');
    expect(item().querySelector('.fspin')).not.toBeNull();
    await waitFor(() => expect(item()).not.toHaveAttribute('aria-busy'));
    expect(item().querySelector('.fspin')).toBeNull();
  });

  it('shows the personal-use tag and note, and the licence, for a personal-use font', () => {
    const e = pickerSections('best')
      .flatMap((s) => s.fonts)
      .find((f) => f.personalUse)!;
    setup();
    fireEvent.click(q('button.fontpick')!);
    const item = q(`[data-pickfont="${e.id}"]`)!.closest('.fcell') as HTMLElement;
    expect(item.querySelector('.tag')).toHaveTextContent(strings.fonts.personalUse);
    expect(strings.fonts.personalUse).toBe('Personal use only');
    expect(item.textContent).toContain(strings.fonts.personalUseNote);
    expect(item.textContent).toContain(strings.fonts.licence(e.licence));
    const plain = q('[data-pickfont="caffeine_KOR"]')!.closest('.fcell') as HTMLElement;
    expect(plain.querySelector('.tag')).toBeNull();
    expect(plain.textContent).not.toContain(strings.fonts.personalUseNote);
  });

  it('Escape and the close button close it', () => {
    setup();
    fireEvent.click(q('button.fontpick')!);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(st().modal).toBeNull();
    fireEvent.click(q('button.fontpick')!);
    fireEvent.click(q('#fontsModal .x')!);
    expect(useEditor.getState().modal).toBeNull();
  });
});
