import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { st } from './helpers';
import { isText } from '../../src/doc/model';
import { RightPanel } from '../../src/panels/RightPanel';
import { resetEditor } from '../../src/state/store';
import { strings } from '../../src/strings';
import { MONOGRAMS } from '../../src/templates/monograms';

vi.mock('../../src/fonts/load', async (orig) => {
  const { diskFonts } = await import('../templates/fontsFromDisk');
  return diskFonts(await orig());
});

afterEach(cleanup);
beforeEach(() => {
  resetEditor();
  st().setTool('templates');
});

const name = (id: string) => MONOGRAMS.find((t) => t.id === id)!.name;

describe('TemplatesPanel', () => {
  it('shows the title, tip, every category and the Monograms cards', () => {
    const { container } = render(<RightPanel />);
    expect(screen.getByText(strings.tpl.title).tagName).toBe('H3');
    expect(container.querySelector('p.tip')).toHaveTextContent(strings.tpl.tip);
    const cats = [...container.querySelectorAll('.cats .opt')];
    expect(cats.map((b) => b.textContent)).toEqual(Object.values(strings.tpl.cats));
    expect(container.querySelector('.cats .opt.on')).toHaveTextContent(strings.tpl.cats.mono);
    const cards = [...container.querySelectorAll('.tplgrid .tplcard')];
    expect(cards.map((c) => c.textContent)).toEqual(MONOGRAMS.map((t) => t.name));
    expect(cards.every((c) => c.querySelector('canvas'))).toBe(true);
  });

  it('a category with no templates yet says they arrive later', () => {
    const { container } = render(<RightPanel />);
    fireEvent.click(screen.getByText(strings.tpl.cats.names));
    expect(container.querySelector('.tplcard')).toBeNull();
    expect(screen.getByText(strings.later.body)).toBeInTheDocument();
    expect(st().tplCat).toBe('names');
  });

  it('opening Classic monogram shows the preview, the initials field and Add', () => {
    const { container } = render(<RightPanel />);
    fireEvent.click(screen.getByText(name('mono-classic')));
    expect(container.querySelector('canvas#tplPreview.tplprev')).toBeInTheDocument();
    const input = container.querySelector<HTMLInputElement>('input.textin')!;
    expect(input.maxLength).toBe(3);
    expect(input.value).toBe(strings.tpl.defs.initials);
    expect(screen.getByText(strings.tpl.fields.initials3).tagName).toBe('H4');
    expect(screen.getByText(strings.tpl.add)).toHaveClass('bigbtn', 'solid');
    fireEvent.click(screen.getByText(strings.tpl.back));
    expect(container.querySelector('.tplgrid')).toBeInTheDocument();
  });

  it('Add to my design adds the letters as one undo step and selects only them', async () => {
    const { container } = render(<RightPanel />);
    fireEvent.click(screen.getByText(name('mono-classic')));
    fireEvent.change(container.querySelector('input.textin')!, { target: { value: 'XYZ' } });
    fireEvent.click(screen.getByText(strings.tpl.add));
    await waitFor(() => expect(st().doc.objects).toHaveLength(3));
    const objs = st().doc.objects;
    expect(objs.every(isText)).toBe(true);
    expect(objs.map((o) => isText(o) && o.text)).toEqual(['X', 'Y', 'Z']);
    expect(st().selIds()).toEqual(objs.map((o) => o.id));
    expect(st().tool).toBe('select');
    expect(st().toast?.text).toBe(strings.tpl.added);
    expect(st().canUndo).toBe(true);
    act(() => st().undo());
    expect(st().doc.objects).toHaveLength(0);
    expect(st().canUndo).toBe(false);
  });
});
