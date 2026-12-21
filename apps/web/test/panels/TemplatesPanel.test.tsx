import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { st } from './helpers';
import { isText } from '../../src/doc/model';
import { RightPanel } from '../../src/panels/RightPanel';
import { resetEditor } from '../../src/state/store';
import { useTuneUI } from '../../src/state/tuning';
import { strings } from '../../src/strings';
import { MONOGRAMS } from '../../src/templates/monograms';
import { TEMPLATES } from '../../src/templates/build';
import type { Template } from '../../src/templates/helpers';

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

  it('a category with no templates says they arrive later', async () => {
    // every real category has templates now, so empty the Family & gifts list for this test only
    const build = await import('../../src/templates/build');
    const spy = vi
      .spyOn(build, 'templatesIn')
      .mockImplementation((cat) =>
        cat === 'family' ? [] : TEMPLATES.filter((t) => t.cat === cat),
      );
    try {
      const { container } = render(<RightPanel />);
      fireEvent.click(screen.getByText(strings.tpl.cats.family));
      expect(container.querySelector('.tplcard')).toBeNull();
      expect(screen.getByText(strings.later.body)).toBeInTheDocument();
      expect(st().tplCat).toBe('family');
    } finally {
      spy.mockRestore();
    }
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

  it('on the Small hoop a left-out line says so, and the note shows on a template made for bigger hoops (#125)', () => {
    const { container } = render(<RightPanel />);
    act(() => st().openTemplate('mono-script'));
    expect(screen.queryByText(strings.tpl.bigHoopsOnly)).toBeNull();
    act(() => st().setHoop('small'));
    expect(screen.getByText(strings.tpl.bigHoopsOnly)).toHaveClass('tip');
    // the words stay in the box, ready for a bigger hoop
    expect(container.querySelectorAll<HTMLInputElement>('input.textin')[1]!.value).toBe(
      strings.tpl.defs.name,
    );
    act(() => st().openTemplate('tag'));
    expect(screen.getByText(strings.tpl.bigHoopTemplate)).toBeInTheDocument();
    act(() => st().setHoop('medium'));
    expect(screen.queryByText(strings.tpl.bigHoopTemplate)).toBeNull();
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

  it('a test sew-out shows its note, no colour palette, and Add switches the fabric', async () => {
    const { container } = render(<RightPanel />);
    fireEvent.click(screen.getByText(strings.tpl.cats.test));
    fireEvent.click(screen.getByText(strings.tpl.names['test-knit']));
    const warn = container.querySelector<HTMLElement>('div.warn')!;
    expect(warn).toHaveTextContent(
      strings.tpl.testNote(strings.tpl.testWhat['test-knit']).replaceAll('**', ''),
    );
    expect(warn.style.marginTop).toBe('12px');
    expect(screen.queryByText(strings.tpl.mainColor)).toBeNull();
    expect(st().doc.fabric).toBe('woven');
    fireEvent.click(screen.getByText(strings.tpl.add));
    await waitFor(() => expect(st().doc.objects.length).toBeGreaterThan(0));
    expect(st().doc.fabric).toBe('knit');
    expect(st().toast?.text).not.toBe(strings.tpl.needsBigHoop);
  });

  it('a test sew-out on the Small hoop also says it needs a bigger hoop', async () => {
    st().setHoop('small');
    render(<RightPanel />);
    fireEvent.click(screen.getByText(strings.tpl.cats.test));
    fireEvent.click(screen.getByText(strings.tpl.names['test-knit']));
    fireEvent.click(screen.getByText(strings.tpl.add));
    await waitFor(() => expect(st().doc.fabric).toBe('knit'));
    await waitFor(() => expect(st().toast?.text).toBe(strings.tpl.needsBigHoop));
  });

  it.each([
    ['goes back to the list', () => fireEvent.click(screen.getByText(strings.tpl.back))],
    ['opens another template', () => act(() => st().openTemplate('mono-circle'))],
  ])('Add adds nothing when the user %s while the fonts load (#73)', async (_what, leave) => {
    const fonts = await import('../../src/canvas/fonts');
    const pending: ((ok: boolean) => void)[] = [];
    const spy = vi
      .spyOn(fonts, 'ensureFonts')
      .mockImplementation(() => new Promise<boolean>((r) => pending.push(r)));
    try {
      render(<RightPanel />);
      fireEvent.click(screen.getByText(name('mono-classic')));
      fireEvent.click(screen.getByText(strings.tpl.add));
      leave();
      await act(async () => {
        for (const r of pending) r(true);
        await Promise.resolve();
      });
      expect(st().doc.objects).toHaveLength(0);
      expect(st().toast?.text).not.toBe(strings.tpl.added);
    } finally {
      spy.mockRestore();
    }
  });

  it('draws no preview or thumbnails when the fonts fail to load (#73)', async () => {
    const fonts = await import('../../src/canvas/fonts');
    const thumb = await import('../../src/templates/thumb');
    const spy = vi.spyOn(fonts, 'ensureFonts').mockResolvedValue(false);
    const draw = vi.spyOn(thumb, 'drawTplThumb');
    try {
      render(<RightPanel />);
      await waitFor(() => expect(spy).toHaveBeenCalled());
      fireEvent.click(screen.getByText(name('mono-classic')));
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
      await act(async () => {
        await Promise.resolve();
      });
      expect(draw).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      draw.mockRestore();
    }
  });

  it('a select field renders a select, and changing it rebuilds the preview', async () => {
    const build = vi.fn(() => []);
    const T: Template = {
      id: 'x-select',
      cat: 'mono',
      name: 'Select test',
      fonts: ['caffeine_KOR'],
      fields: [
        {
          k: 'S',
          label: 'Pick one',
          def: 'a',
          type: 'select',
          options: [
            ['a', 'Alpha'],
            ['b', 'Beta'],
          ],
        },
      ],
      build,
    };
    // a stand-in for the lookup, not a push into the readonly TEMPLATES list (#75)
    const lib = await import('../../src/templates/build');
    const real = lib.templateById;
    const spy = vi
      .spyOn(lib, 'templateById')
      .mockImplementation((id) => (id === T.id ? T : real(id)));
    try {
      st().openTemplate('x-select');
      render(<RightPanel />);
      const sel = screen.getByLabelText('Pick one') as HTMLSelectElement;
      expect(sel.tagName).toBe('SELECT');
      expect([...sel.options].map((o) => o.textContent)).toEqual(['Alpha', 'Beta']);
      await waitFor(() => expect(build).toHaveBeenCalled());
      fireEvent.change(sel, { target: { value: 'b' } });
      await waitFor(() =>
        expect(build.mock.calls.some((c) => (c as unknown as [{ S: string }])[0].S === 'b')).toBe(
          true,
        ),
      );
    } finally {
      spy.mockRestore();
    }
  });
});

describe('TemplatesPanel tune test results', () => {
  it('a test sew-out has "I sewed it" that opens the test tab for its own fabric', () => {
    const { container } = render(<RightPanel />);
    fireEvent.click(screen.getByText(strings.tpl.cats.test));
    fireEvent.click(screen.getByText(strings.tpl.names['test-knit']));
    expect(st().doc.fabric).toBe('woven');
    const b = container.querySelector<HTMLButtonElement>('button.bigbtn[data-act="tunetest"]')!;
    expect(b).toHaveTextContent(strings.tpl.tuneTest);
    fireEvent.click(b);
    expect(st().modal).toBe('tune');
    expect(useTuneUI.getState()).toMatchObject({ tab: 'test', fabric: 'knit' });
  });

  it('other templates have no such button, nor a checklist one', () => {
    const { container } = render(<RightPanel />);
    fireEvent.click(screen.getByText(name('mono-classic')));
    expect(container.querySelector('[data-act="tunetest"]')).toBeNull();
    expect(container.querySelector('[data-act="checklist"]')).toBeNull();
  });

  it('the checklist button comes before it and writes the towel sheet', () => {
    const { container } = render(<RightPanel />);
    fireEvent.click(screen.getByText(strings.tpl.cats.test));
    fireEvent.click(screen.getByText(strings.tpl.names['test-towel']));
    const c = container.querySelector<HTMLButtonElement>('button.bigbtn[data-act="checklist"]')!;
    expect(c).toHaveTextContent(strings.tpl.checklist);
    expect(c.nextElementSibling).toBe(container.querySelector('[data-act="tunetest"]'));
    const write = vi.fn();
    vi.spyOn(window, 'open').mockReturnValue({
      document: { write, close: vi.fn() },
    } as unknown as Window);
    fireEvent.click(c);
    const page = write.mock.calls[0]![0] as string;
    expect(page).toContain(
      strings.sheet.title(strings.tpl.names['test-towel']).replace('&', '&amp;'),
    );
    expect(page).toContain(strings.sheet.setup.towel.needle);
    vi.restoreAllMocks();
  });

  it('the note shows the scrap in bold', () => {
    const { container } = render(<RightPanel />);
    fireEvent.click(screen.getByText(strings.tpl.cats.test));
    fireEvent.click(screen.getByText(strings.tpl.names['test-towel']));
    expect(container.querySelector('.warn b')).toHaveTextContent(
      strings.tpl.testWhat['test-towel'],
    );
  });
});
