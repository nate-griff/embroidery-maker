import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { st } from './helpers';
import { RightPanel } from '../../src/panels/RightPanel';
import { PicturePanel } from '../../src/panels/PicturePanel';
import { resetEditor } from '../../src/state/store';
import { strings } from '../../src/strings';
import type { BitmapObject } from '../../src/doc/model';
import { bitmapObj } from '../canvas/bitmapObj';

afterEach(cleanup);
beforeEach(resetEditor);

const add = (over: Partial<BitmapObject> = {}) => {
  const { id: _id, ...o } = bitmapObj(2, 2, [0, 1, -1, 1], { name: 'Cat', mmW: 40, ...over });
  void _id;
  return st().addObject(o);
};
const obj = (id: number) => st().doc.objects.find((o) => o.id === id) as BitmapObject;

describe('PicturePanel', () => {
  it('shows the name and one chip per colour in use, and no wizard button without a stored original', () => {
    const id = add();
    const { container } = render(<PicturePanel id={id} />);
    expect(container.querySelector('h3')?.textContent).toBe('Cat');
    expect(container.querySelectorAll('.chip')).toHaveLength(2);
    expect(screen.queryByText(strings.picture.editColors)).toBeNull();
    expect(container.querySelector('.tip')?.textContent).toBe(strings.picture.chipTip('Cat'));
  });

  it('falls back to "Picture" without a name, and a selected picture opens this panel', () => {
    const id = add({ name: undefined });
    st().setSel([id]);
    const { container } = render(<RightPanel />);
    expect(container.querySelector('h3')?.textContent).toBe(strings.picture.name);
  });

  it('a chip then a palette colour changes only that entry, in one undo step', () => {
    const id = add();
    const before = obj(id).palette;
    const labels = obj(id).labels;
    const { container } = render(<PicturePanel id={id} />);
    fireEvent.click(container.querySelector('[data-chip="1"]')!);
    expect(screen.getByText(strings.picture.pickTip)).toBeTruthy();
    fireEvent.click(container.querySelector('[data-pal="chip"] [data-rgb="20,20,20"]')!);
    const after = obj(id).palette;
    expect(after[0]).toEqual(before[0]);
    expect(after[1]).toEqual([20, 20, 20]);
    expect(obj(id).labels).toBe(labels);
    act(() => st().undo());
    expect(obj(id).palette).toEqual(before);
  });

  it('the size slider sets mmW and shows it in inches', () => {
    const id = add();
    const { container } = render(<PicturePanel id={id} />);
    fireEvent.change(container.querySelector('#pSize')!, { target: { value: '60' } });
    expect(obj(id).mmW).toBe(60);
    expect(container.querySelector('#pSizeOut')?.textContent).toBe(strings.picture.wide('2.4'));
  });

  it('a size drag is one undo step, and undo puts the size and the labels back (#89)', () => {
    const id = add();
    const labels = obj(id).labels;
    const { container } = render(<PicturePanel id={id} />);
    const slider = container.querySelector('#pSize')!;
    for (const v of ['45', '52', '60', '71']) fireEvent.change(slider, { target: { value: v } });
    expect(obj(id).mmW).toBe(71);
    act(() => st().undo());
    expect(obj(id).mmW).toBe(40);
    expect(obj(id).labels).toBe(labels);
    expect(container.querySelector('#pSizeOut')?.textContent).toBe(strings.picture.wide('1.6'));
    act(() => st().redo());
    expect(obj(id).mmW).toBe(71);
  });

  it('offers stitches and density like other objects', () => {
    const id = add();
    const { container } = render(<PicturePanel id={id} />);
    fireEvent.click(container.querySelector('[data-val="fill"]')!);
    expect(obj(id).stitch).toBe('fill');
  });
});
