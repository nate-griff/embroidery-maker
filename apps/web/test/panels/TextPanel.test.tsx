import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bitmapObj } from '../canvas/bitmapObj';
import { measurersMade, st, textObj } from './helpers';
import { newText } from '../../src/canvas/objects';
import { hoopById, isText, type TextObject } from '../../src/doc/model';
import { TextPanel } from '../../src/panels/TextPanel';
import { resetEditor } from '../../src/state/store';
import { tuneSet, useTuning } from '../../src/state/tuning';
import { strings } from '../../src/strings';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
beforeEach(() => {
  resetEditor();
  localStorage.clear();
  useTuning.setState({ tuning: {}, log: {}, canUndo: false });
});

const setup = (over: Partial<TextObject> = {}) => {
  const id = st().addObject(textObj(over));
  const view = render(<TextPanel id={id} />);
  const obj = () => st().doc.objects.find((o) => o.id === id) as TextObject;
  return { id, obj, ...view };
};

describe('TextPanel', () => {
  it('makes no new text measurer on store updates, such as each drag frame (#89)', () => {
    const id = st().addObject(textObj());
    st().addObject(bitmapObj(2, 2, [0, 0, 0, 0], { mmW: 40 }));
    render(<TextPanel id={id} />);
    measurersMade(0);
    act(() => {
      for (let i = 0; i < 5; i++)
        st().change(null, (d) => {
          const q = d.objects.find((o) => o.id === id)!;
          q.x += 1;
        });
    });
    expect(measurersMade()).toBe(0);
  });

  it('shows the size the default words really have once they are fitted to the hoop', () => {
    // "Your words" in Fredoka is 5.17 em wide (517 units at 100 px). In the Medium hoop (100 mm
    // wide) the 20 mm default is too wide for 85 mm, so fitText shrinks it to 16 mm, 0.4 in tall.
    // Legacy built its panel before fitting and kept showing the stale 0.6 in.
    const hoop = hoopById('medium');
    const o = newText(hoop, [20, 20, 20], { width: () => 517 });
    expect(o.size).toBe(16);
    const id = st().addObject(o);
    const { container } = render(<TextPanel id={id} />);
    expect(container.querySelector('#pSizeOut')?.textContent).toBe(strings.text.tall('0.4'));
  });

  it('lists the controls in legacy order', () => {
    const { container } = setup();
    const heads = [...container.querySelectorAll('h3, h4')].map((h) => h.textContent);
    expect(heads).toEqual([
      strings.text.title,
      strings.text.letterStyle,
      strings.text.letters,
      strings.text.letterColor,
      strings.text.wordShape,
      strings.text.space,
      strings.text.size,
      strings.stitch.title,
      strings.stitch.density,
      strings.panel.turn,
    ]);
    expect(container.querySelector('#pText')).toHaveValue('Hi');
  });

  it("offers the font's own colours only for a Sews best font made in several (#68)", () => {
    for (const font of ['fredoka', 'caffeine_KOR', 'dinomouse72', 'roman_ags']) {
      const { container, unmount } = setup({ font });
      expect(container.querySelector('#pFontColors'), font).toBeNull();
      unmount();
    }
    for (const font of [
      'kum_tsoan_AGS',
      'decadent_flowers_monogram',
      'initials_XL',
      'initials_medium',
      'circular_3letters_monogram',
    ]) {
      const { container, unmount } = setup({ font });
      const box = container.querySelector<HTMLInputElement>('#pFontColors');
      expect(box, font).not.toBeNull();
      // on by default
      expect(box!.checked).toBe(true);
      expect(screen.getByText(strings.text.fontColors)).toBeTruthy();
      unmount();
    }
    // the letters must be filled to sew in any colour
    const { container } = setup({ font: 'kum_tsoan_AGS', filled: false, outline: true });
    expect(container.querySelector('#pFontColors')).toBeNull();
  });

  it("unticking Use the font's colors sews every letter in the letter color", () => {
    const { container, obj } = setup({ font: 'kum_tsoan_AGS' });
    expect(obj().fontColors).toBeUndefined();
    expect(screen.getByText(strings.text.fontColorsTip(3))).toBeTruthy();
    fireEvent.click(container.querySelector('#pFontColors')!);
    expect(obj().fontColors).toBe(false);
    expect(screen.queryByText(strings.text.fontColorsTip(3))).toBeNull();
    fireEvent.click(container.querySelector('#pFontColors')!);
    expect(obj().fontColors).toBe(true);
    act(() => st().undo());
    expect(obj().fontColors).toBe(false);
  });

  it('typing edits the text, and three quick edits are one undo step', () => {
    const { container, obj } = setup();
    const ta = container.querySelector('#pText')!;
    fireEvent.change(ta, { target: { value: 'Hi!' } });
    fireEvent.change(ta, { target: { value: 'Hi!!' } });
    fireEvent.change(ta, { target: { value: 'Hi!!!' } });
    expect(obj().text).toBe('Hi!!!');
    st().undo();
    expect(obj().text).toBe('Hi');
  });

  it('Arch up sets arch > 0 and shows How much curve', () => {
    const { obj } = setup();
    expect(screen.queryByText(strings.text.curve)).toBeNull();
    fireEvent.click(screen.getByText(strings.text.archUp));
    expect(obj().arch).toBeGreaterThan(0);
    expect(screen.getByText(strings.text.curve)).toBeInTheDocument();
  });

  it('Around a circle shows Circle size when the text has a radius', () => {
    const { obj } = setup();
    fireEvent.click(screen.getByText(strings.text.circle));
    expect(obj().arch).toBe(185);
    // legacy: the radius slider appears once the object has a radius (the canvas sets it)
    expect(screen.queryByText(strings.text.circleSize)).toBeNull();
    cleanup();
    setup({ arch: 185, radius: 30 });
    expect(screen.getByText(strings.text.circleSize)).toBeInTheDocument();
    expect(screen.queryByText(strings.text.curve)).toBeNull();
  });

  it('choosing a straight shape drops the radius', () => {
    const { obj } = setup({ arch: 185, radius: 30 });
    fireEvent.click(screen.getByText(strings.text.straight));
    expect(obj().arch).toBe(0);
    expect(obj().radius).toBeUndefined();
  });

  it('the size readout shows inches tall', () => {
    const { container } = setup({ size: 20 });
    expect(container.querySelector('#pSizeOut')).toHaveTextContent(strings.text.tall('0.6'));
  });

  it('the size slider updates size, clears _fit and warns when small', () => {
    const { container, obj } = setup({ size: 20, _fit: 20 });
    const warn = container.querySelector('#pSizeWarn') as HTMLElement;
    expect(warn).toHaveTextContent(strings.text.sizeWarn);
    expect(warn.hidden).toBe(true); // 14 mm >= 5 for woven
    fireEvent.change(container.querySelector('#pSize')!, { target: { value: '6' } });
    expect(obj().size).toBe(6);
    expect(obj()._fit).toBe(0);
    expect(warn.hidden).toBe(false);
  });

  it("the small-letter warning follows the fabric's tuned minimum letter", () => {
    // size 10 is 7 mm letters: fine at woven's 5 mm, small once the minimum is 9
    const { container } = setup({ size: 10 });
    const warn = container.querySelector('#pSizeWarn') as HTMLElement;
    expect(warn.hidden).toBe(true);
    act(() => {
      tuneSet('woven', { minLetter: 9 }, 'test');
    });
    expect(warn.hidden).toBe(false);
  });

  it('Letters: Outlined hides the fill, Filled + outline keeps it', () => {
    const { obj, container } = setup();
    fireEvent.click(screen.getByText(strings.text.outlined));
    expect(obj()).toMatchObject({ filled: false, outline: true, outlineW: 1.5 });
    expect(obj().outlineColor).toEqual(obj().color);
    expect(screen.queryByText(strings.text.letterColor)).toBeNull();
    expect(screen.getByText(strings.text.outlineColor)).toBeInTheDocument();
    fireEvent.click(screen.getByText(strings.text.both));
    expect(obj()).toMatchObject({ filled: true, outline: true });
    expect(container.querySelector('#pOutW')).toBeInTheDocument();
  });

  it('shadow checkbox toggles shadow and shows its palette', () => {
    const { obj, container } = setup();
    fireEvent.click(screen.getByLabelText(strings.text.shadow));
    expect(obj().shadow).toBe(true);
    expect(container.querySelector('[data-pal="shadow"]')).toBeInTheDocument();
  });

  it('a letter colour click recolours the object and the current colour', () => {
    const { obj, container } = setup();
    fireEvent.click(container.querySelectorAll('[data-pal="main"] button.sw')[0]!);
    expect(obj().color).toEqual([20, 20, 20]);
    expect(st().color).toEqual([20, 20, 20]);
  });

  it('stitch and density choices are stored on the object', () => {
    const { obj } = setup();
    fireEvent.click(screen.getByText(strings.stitch.satin));
    fireEvent.click(screen.getByText(strings.stitch.dense));
    expect(obj()).toMatchObject({ stitch: 'satin', density: 'dense' });
    expect(screen.getByText(strings.stitch.satinTip)).toBeInTheDocument();
    expect(screen.getByText(strings.stitch.denseTip)).toBeInTheDocument();
  });

  it('a Sews best font offers only Auto and Outline, with a note and no density (#119)', () => {
    const { obj } = setup({ font: 'caffeine_KOR', stitch: 'satin', density: 'dense' });
    for (const k of ['satin', 'fill', 'applique', 'density'] as const)
      expect(screen.queryByText(strings.stitch[k])).toBeNull();
    // a stored Satin sews as digitized, so it shows as Auto
    expect(screen.getByText(strings.stitch.auto).closest('button')).toHaveClass('on');
    expect(screen.getByText(strings.stitch.digitizedTip)).toBeInTheDocument();
    fireEvent.click(screen.getByText(strings.stitch.outline));
    expect(obj().stitch).toBe('outline');
    expect(screen.getByText(strings.stitch.outlineTip)).toBeInTheDocument();
    fireEvent.click(screen.getByText(strings.stitch.auto));
    expect(obj().stitch).toBe('auto');
  });

  it('text objects get no Appliqué, and outline hides the density picker', () => {
    setup({ stitch: 'outline' });
    expect(screen.queryByText(strings.stitch.applique)).toBeNull();
    expect(screen.queryByText(strings.stitch.density)).toBeNull();
  });

  it('Turn slider sets rot with its degree readout, coalescing into one undo', () => {
    const { container, obj } = setup();
    fireEvent.change(container.querySelector('#pRot')!, { target: { value: '10' } });
    fireEvent.change(container.querySelector('#pRot')!, { target: { value: '25' } });
    expect(obj().rot).toBe(25);
    expect(container.querySelector('#pRotOut')).toHaveTextContent('25°');
    st().undo();
    expect(obj().rot).toBe(0);
  });

  it('Acts: Center left–right replaces Flip for text; Delete removes the object', () => {
    const { id } = setup({ x: 30 });
    expect(screen.queryByText(strings.acts.flip)).toBeNull();
    fireEvent.click(screen.getByText(strings.acts.hcenter));
    expect(Math.abs(st().doc.objects[0]!.x)).toBeLessThan(1);
    fireEvent.click(screen.getByText(strings.acts.del));
    expect(st().doc.objects.find((o) => o.id === id)).toBeUndefined();
  });

  it('Bring to front moves the object last and toasts', () => {
    const { id } = setup();
    st().addObject(textObj({ text: 'Other' }));
    st().setSel([id]);
    fireEvent.click(screen.getByText(strings.acts.front));
    const last = st().doc.objects.at(-1)!;
    expect(last.id).toBe(id);
    expect(isText(last)).toBe(true);
    expect(st().toast?.text).toBe(strings.acts.toFront);
    fireEvent.click(screen.getByText(strings.acts.back));
    expect(st().doc.objects[0]!.id).toBe(id);
  });

  it('Copy adds an offset copy and selects it', () => {
    const { id } = setup();
    fireEvent.click(screen.getByText(strings.acts.copy));
    expect(st().doc.objects).toHaveLength(2);
    expect(st().sel).not.toBe(id);
  });

  describe('the picture behind the words', () => {
    const bmp = (over: Record<string, unknown> = {}) => {
      const { id: _id, ...o } = bitmapObj(2, 2, [0, 1, -1, 1], { mmW: 40, ...over });
      void _id;
      return st().addObject(o);
    };
    const heads = (c: HTMLElement) => [...c.querySelectorAll('h4')].map((h) => h.textContent);

    it('shows the three-way choice when a picture is under the words, "Keep it" for words without a choice', () => {
      bmp();
      const { container, obj } = setup();
      expect(heads(container)).toContain(strings.clearUnder.title);
      const on = container.querySelector('.seg:nth-of-type(2) .on, [data-val="keep"].on');
      expect(on?.textContent).toBe(strings.clearUnder.keep);
      expect(screen.getByText(strings.clearUnder.keepTip)).toBeTruthy();
      expect(obj().clearUnder).toBeUndefined();
    });

    it('a new text has "Clear it" picked, and choosing "Keep it" or "Clear around letters" is stored', () => {
      bmp();
      const id = st().addObject(newText(hoopById('medium'), [20, 20, 20], { width: () => 100 }));
      const { container } = render(<TextPanel id={id} />);
      const obj = () => st().doc.objects.find((o) => o.id === id) as TextObject;
      expect(container.querySelector('[data-val="box"].on')?.textContent).toBe(
        strings.clearUnder.box,
      );
      expect(screen.getByText(strings.clearUnder.boxTip)).toBeTruthy();
      fireEvent.click(screen.getByText(strings.clearUnder.keep));
      expect(obj().clearUnder).toBe('keep');
      fireEvent.click(screen.getByText(strings.clearUnder.letters));
      expect(obj().clearUnder).toBe('letters');
      expect(screen.getByText(strings.clearUnder.lettersTip)).toBeTruthy();
    });

    it('is absent with no picture under the words, or a picture that is not under them', () => {
      const a = setup();
      expect(heads(a.container)).not.toContain(strings.clearUnder.title);
      cleanup();
      resetEditor();
      bmp({ x: 500 });
      const b = setup();
      expect(heads(b.container)).not.toContain(strings.clearUnder.title);
    });
  });
});
