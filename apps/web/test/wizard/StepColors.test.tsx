import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { colorName } from '../../src/components/colorName';
import { isBitmap, type BitmapObject } from '../../src/doc/model';
import { PicturePanel } from '../../src/panels/PicturePanel';
import {
  clearSources,
  getSource,
  hasSource,
  type PictureSource,
} from '../../src/state/pictureSources';
import { resetEditor, useEditor } from '../../src/state/store';
import { openWizard, useWizard } from '../../src/state/wizard';
import { strings } from '../../src/strings';
import { applyOps, pictureFromWizard } from '../../src/wizard/colors';
import PictureWizard from '../../src/wizard/PictureWizard';

const q = (c: ParentNode, sel: string) => c.querySelector<HTMLElement>(sel)!;
const RED: [number, number, number] = [200, 30, 40];
const BLUE: [number, number, number] = [30, 60, 200];

/** A w x h photo, left half red and right half blue, with `mask` 1 where `keep` says so. */
function source(
  w: number,
  h: number,
  keep: (x: number, y: number) => boolean = () => true,
  over: Partial<PictureSource> = {},
): PictureSource {
  const rgb = new Uint8ClampedArray(3 * w * h);
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = x < w / 2 ? RED : BLUE;
      rgb.set(c, 3 * (y * w + x));
      mask[y * w + x] = keep(x, y) ? 1 : 0;
    }
  return {
    rgb,
    w,
    h,
    mask,
    loop: null,
    whole: true,
    bg: null,
    bgMode: 'off',
    tighten: true,
    nColors: 5,
    simp: 4,
    ops: [],
    ...over,
  };
}

const start = (src: PictureSource, mode: 'add' | 'trace' = 'add') => {
  resetEditor();
  useWizard.setState({ mode, editId: null, step: 3, src, pending: null });
};
const rows = (c: HTMLElement) => c.querySelectorAll('#wPalette li');
const ready = (c: HTMLElement, n: number) => waitFor(() => expect(rows(c)).toHaveLength(n));

beforeEach(() => {
  clearSources();
  resetEditor();
});
afterEach(cleanup);

describe('step 3', () => {
  it('lists the two colours after the pause, with "Working…" until then', async () => {
    start(source(60, 60));
    const { container } = render(<PictureWizard />);
    expect(q(container, '#busy3').hidden).toBe(false);
    expect(q(container, '#busy3')).toHaveTextContent(strings.wizard.working);
    await ready(container, 2);
    expect(q(container, '#busy3').hidden).toBe(true);
    expect(q(container, '#ncolors')).toHaveValue('5');
    expect(q(container, '#simp')).toHaveValue('4');
    expect(q(container, '#wDone')).toHaveTextContent(strings.wizard.done);
    expect(q(container, '#wDone')).not.toBeDisabled();
    expect(q(container, '#wUndo')).toBeDisabled();
    expect(q(container, '#wRestore')).toBeDisabled();
  });

  it('✕ removes a colour, Undo removal brings it back, Bring back everything clears', async () => {
    start(source(60, 60));
    const { container } = render(<PictureWizard />);
    await ready(container, 2);
    fireEvent.click(q(container, '[data-rmc="0"]'));
    await ready(container, 1);
    expect(useWizard.getState().src!.ops).toHaveLength(1);
    fireEvent.click(q(container, '#wUndo'));
    await ready(container, 2);
    fireEvent.click(q(container, '[data-rmc="0"]'));
    fireEvent.click(q(container, '#wRestore'));
    await ready(container, 2);
    expect(useWizard.getState().src!.ops).toEqual([]);
    expect(q(container, '#wUndo')).toBeDisabled();
  });

  it('tapping a shape on the picture removes it', async () => {
    start(source(60, 60));
    const { container } = render(<PictureWizard />);
    await ready(container, 2);
    fireEvent.click(q(container, '#wColors'), { clientX: 10, clientY: 30 });
    await ready(container, 1);
    expect(useWizard.getState().src!.ops).toEqual([{ pt: [10, 30] }]);
    // the view now starts at the blue part, so x 0 is the checkered margin: nothing happens
    fireEvent.click(q(container, '#wColors'), { clientX: 0, clientY: 30 });
    expect(useWizard.getState().src!.ops).toHaveLength(1);
  });

  it('changing the number of colours simplifies again and keeps the removals', async () => {
    start(source(60, 60));
    const { container } = render(<PictureWizard />);
    await ready(container, 2);
    fireEvent.click(q(container, '[data-rmc="1"]'));
    await ready(container, 1);
    fireEvent.change(q(container, '#ncolors'), { target: { value: '3' } });
    expect(q(container, '#busy3').hidden).toBe(false);
    await waitFor(() => expect(q(container, '#busy3').hidden).toBe(true));
    expect(useWizard.getState().src!.nColors).toBe(3);
    expect(useWizard.getState().src!.ops).toHaveLength(1);
    expect(rows(container)).toHaveLength(1);
  });

  it('removing every colour disables Add to my design', async () => {
    start(source(60, 60));
    const { container } = render(<PictureWizard />);
    await ready(container, 2);
    fireEvent.click(q(container, '[data-rmc="0"]'));
    await ready(container, 1);
    fireEvent.click(q(container, '[data-rmc="0"]'));
    await ready(container, 0);
    expect(q(container, '#wDone')).toBeDisabled();
  });

  it('the background note switches how the backdrop is left out', async () => {
    const nm = colorName([255, 255, 255]);
    start(source(60, 60, () => true, { bg: [255, 255, 255], bgMode: 'outside' }));
    const { container } = render(<PictureWizard />);
    await ready(container, 2);
    expect(q(container, '#autoNote').hidden).toBe(false);
    expect(q(container, '#autoNote')).toHaveTextContent(strings.wizard.bgLeft(nm, true));
    fireEvent.click(q(container, '[data-bg="everywhere"]'));
    expect(useWizard.getState().src!.bgMode).toBe('everywhere');
    expect(q(container, '#autoNote')).toHaveTextContent(strings.wizard.bgLeft(nm, false));
    fireEvent.click(q(container, '[data-bg="off"]'));
    expect(q(container, '#autoNote')).toHaveTextContent(strings.wizard.bgOff(nm));
    expect(q(container, '[data-bg="outside"]')).toHaveTextContent(strings.wizard.bgLeaveOut(nm));
    await waitFor(() => expect(q(container, '#busy3').hidden).toBe(true));
  });

  it('Trace goes to step 4; Back goes to step 2', async () => {
    start(source(60, 60));
    const { container } = render(<PictureWizard />);
    await ready(container, 2);
    fireEvent.click(q(container, '#wBack3'));
    expect(useWizard.getState().step).toBe(2);
    cleanup();
    start(source(60, 60));
    const r = render(<PictureWizard />);
    await ready(r.container, 2);
    fireEvent.click(q(r.container, '#wTraceBtn'));
    expect(useWizard.getState().step).toBe(4);
  });
});

describe('pictureFromWizard', () => {
  it('a 100 x 50 crop on a 100 x 100 mm hoop is 75 mm wide', () => {
    const src = source(100, 100, (_x, y) => y >= 25 && y < 75);
    const o = pictureFromWizard(src, { w: 100, h: 100 })!;
    expect([o.w, o.h]).toEqual([100, 50]);
    expect(o.mmW).toBe(75);
    expect(o).toMatchObject({ type: 'bitmap', name: 'Picture', x: 0, y: 0, rot: 0 });
  });

  it('a 200 x 100 crop on a 100 x 160 mm hoop fits the height', () => {
    const src = source(200, 100);
    const o = pictureFromWizard(src, { w: 100, h: 160 })!;
    expect((o.mmW * o.h) / o.w).toBeLessThanOrEqual(128);
  });

  it('a tall crop is narrowed so its height is 80% of the hoop', () => {
    const src = source(50, 200);
    const o = pictureFromWizard(src, { w: 100, h: 100 })!;
    expect((o.mmW * o.h) / o.w).toBeCloseTo(80);
  });

  it('nothing kept gives null', () => {
    expect(
      pictureFromWizard(
        source(30, 30, () => false),
        { w: 100, h: 100 },
      ),
    ).toBeNull();
  });
});

describe('applyOps', () => {
  // three regions: the white backdrop, an off-white fringe (Lab about 6 from it) and black
  const base = () => ({
    labels: Int32Array.from([0, 1, 2]),
    sm: Uint8ClampedArray.from([255, 255, 255, 240, 240, 236, 10, 10, 10]),
    k: 3,
  });
  const src = (bgMode: PictureSource['bgMode']) =>
    source(3, 1, () => true, { bg: [255, 255, 255], bgMode });

  it('removing the backdrop everywhere also drops its fringe (Lab under 22)', () => {
    const c = applyOps(base(), src('everywhere'));
    expect(c.palette).toEqual([[10, 10, 10]]);
    expect(Array.from(c.labels)).toEqual([-1, -1, 0]);
  });

  it('left in, the backdrop and its fringe stay', () => {
    expect(applyOps(base(), src('off')).palette).toHaveLength(3);
  });
});

describe('adding and updating', () => {
  it('Add to my design adds one selected picture with its source kept', async () => {
    start(source(60, 60));
    const { container } = render(<PictureWizard />);
    await ready(container, 2);
    fireEvent.click(q(container, '#wDone'));
    const s = useEditor.getState();
    const pics = s.doc.objects.filter(isBitmap);
    expect(pics).toHaveLength(1);
    expect(s.sel).toBe(pics[0]!.id);
    expect(hasSource(pics[0]!.id)).toBe(true);
    expect(s.modal).toBeNull();
    expect(pics[0]!.palette).toHaveLength(2);
  });

  it('Change colors & shapes reopens on step 3 with the stored settings; Update picture is one undo step and keeps the height', async () => {
    start(source(60, 60, () => true, { nColors: 3, simp: 6 }));
    const first = render(<PictureWizard />);
    await ready(first.container, 2);
    fireEvent.click(q(first.container, '#wDone'));
    first.unmount();
    const id = useEditor.getState().sel as number;
    const get = () => useEditor.getState().doc.objects.find((o) => o.id === id) as BitmapObject;
    act(() =>
      useEditor.getState().change(null, (d) => {
        const o = d.objects.find((p) => p.id === id) as BitmapObject;
        o.mmW = 30;
        o.x = 12;
      }),
    );
    const heightBefore = (get().mmW * get().h) / get().w;
    const panel = render(<PicturePanel id={id} />);
    fireEvent.click(screen.getByText(strings.picture.editColors));
    panel.unmount();
    expect(useWizard.getState()).toMatchObject({ mode: 'edit', step: 3, editId: id });
    const { container } = render(<PictureWizard />);
    expect(q(container, '#wTitle')).toHaveTextContent(strings.wizard.editTitle);
    expect(q(container, '#ncolors')).toHaveValue('3');
    expect(q(container, '#simp')).toHaveValue('6');
    await ready(container, 2);
    expect(q(container, '#wDone')).toHaveTextContent(strings.wizard.update);
    expect(q(container, '#wTraceBtn').hidden).toBe(true);
    expect(q(container, '#wBack3').hidden).toBe(true);
    fireEvent.click(q(container, '[data-rmc="0"]'));
    await ready(container, 1);
    const before = useEditor.getState().doc.objects.length;
    fireEvent.click(q(container, '#wDone'));
    const after = get();
    expect(useEditor.getState().doc.objects).toHaveLength(before);
    expect(after.palette).toHaveLength(1);
    expect((after.mmW * after.h) / after.w).toBeCloseTo(heightBefore);
    expect(after.x).toBe(12);
    expect(getSource(id)!.ops).toHaveLength(1);
    // one undo step brings the old picture back
    act(() => useEditor.getState().undo());
    expect(get().palette).toHaveLength(2);
    expect(get().mmW).toBe(30);
    // and Change colors & shapes then opens the older picture's settings, not the newer ones (#86)
    const again = render(<PicturePanel id={id} />);
    fireEvent.click(screen.getByText(strings.picture.editColors));
    again.unmount();
    expect(useWizard.getState().src!.ops).toHaveLength(0);
    // redo brings the newer picture and its settings back
    act(() => useEditor.getState().redo());
    const third = render(<PicturePanel id={id} />);
    fireEvent.click(screen.getByText(strings.picture.editColors));
    third.unmount();
    expect(useWizard.getState().src!.ops).toHaveLength(1);
  });

  it('Add to my design is off while a new setting is still being simplified (#86)', async () => {
    start(source(60, 60));
    const { container } = render(<PictureWizard />);
    await ready(container, 2);
    expect(q(container, '#wDone')).toBeEnabled();
    fireEvent.change(q(container, '#ncolors'), { target: { value: '3' } });
    expect(q(container, '#busy3').hidden).toBe(false);
    expect(q(container, '#wDone')).toBeDisabled();
    expect(q(container, '#wTraceBtn')).toBeDisabled();
    await waitFor(() => expect(q(container, '#busy3').hidden).toBe(true));
    expect(q(container, '#wDone')).toBeEnabled();
  });

  it('coming back to step 3 with nothing changed shows the picture at once (#86)', async () => {
    start(source(60, 60));
    const first = render(<PictureWizard />);
    await ready(first.container, 2);
    act(() => useWizard.setState({ step: 4 }));
    act(() => useWizard.setState({ step: 3 }));
    expect(q(first.container, '#busy3').hidden).toBe(true);
    expect(rows(first.container)).toHaveLength(2);
  });

  it('openWizard for edit with a stored source starts on step 3', () => {
    const src = source(20, 20);
    openWizard('edit', 7, src);
    expect(useWizard.getState().step).toBe(3);
  });
});
