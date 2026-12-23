import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { shapeObj, st } from './helpers';
import { isShape, type ShapeObject } from '../../src/doc/model';
import { AddShapePanel } from '../../src/panels/AddShapePanel';
import { ShapePanel } from '../../src/panels/ShapePanel';
import { SH } from '../../src/canvas/shapes';
import { resetEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

afterEach(cleanup);
beforeEach(() => resetEditor());

describe('AddShapePanel', () => {
  it('shows the title, tip, draw button, gallery and colour', () => {
    const { container } = render(<AddShapePanel />);
    expect(screen.getByText(strings.shape.addTitle).tagName).toBe('H3');
    expect(screen.getByText(strings.shape.addTip)).toBeInTheDocument();
    expect(container.querySelector('button.bigbtn')).toHaveTextContent(strings.shape.draw);
    expect(container.querySelector('.cats')).toBeInTheDocument();
    expect(container.querySelector('[data-pal="main"]')).toBeInTheDocument();
  });

  it('clicking the Holiday tab then a shape adds that shape kind', () => {
    st().setTool('shape');
    render(<AddShapePanel />);
    fireEvent.click(screen.getByText(strings.shapeCats.holiday));
    expect(st().shapeCat).toBe('holiday');
    const kind = Object.keys(SH).find((k) => SH[k]!.cat === 'holiday')!;
    fireEvent.click(screen.getByTitle(SH[kind]!.name));
    const o = st().doc.objects[0]!;
    expect(isShape(o) && o.kind).toBe(kind);
    expect(st().tool).toBe('select');
  });

  it('a swatch click sets the current colour', () => {
    const { container } = render(<AddShapePanel />);
    fireEvent.click(container.querySelectorAll('button.sw')[0]!);
    expect(st().color).toEqual([20, 20, 20]);
  });

  it('Draw my own shape switches to the pen tool', () => {
    st().setTool('shape');
    render(<AddShapePanel />);
    fireEvent.click(screen.getByText(strings.shape.draw));
    expect(st().tool).toBe('pen');
  });
});

describe('ShapePanel', () => {
  const setup = (over: Partial<ShapeObject> = {}) => {
    const id = st().addObject(shapeObj(over));
    const view = render(<ShapePanel id={id} />);
    const obj = () => st().doc.objects.find((o) => o.id === id) as ShapeObject;
    return { id, obj, ...view };
  };

  it('is titled by the shape name and sized in inches', () => {
    const { container } = setup();
    expect(container.querySelector('h3')).toHaveTextContent(strings.shapes.heart);
    expect(container.querySelector('#pWOut')).toHaveTextContent(strings.panel.inches('1.6'));
    expect(container.querySelector('#pHOut')).toHaveTextContent(strings.panel.inches('1.4'));
  });

  it('Change to a different shape swaps the kind', () => {
    const { obj, container } = setup();
    expect(container.querySelector('details.more summary')).toHaveTextContent(strings.shape.change);
    fireEvent.click(screen.getByTitle(strings.shapes.star));
    expect(obj().kind).toBe('star');
  });

  it('dragging the custom colour picker is one undo step; each swatch click is its own (#28)', () => {
    const { obj, container } = setup({ color: [1, 2, 3] });
    const picker = container.querySelector('input[data-custom="main"]')!;
    for (const v of ['#102030', '#405060', '#708090'])
      fireEvent.change(picker, { target: { value: v } });
    expect(obj().color).toEqual([0x70, 0x80, 0x90]);
    st().undo(); // the whole drag
    expect(obj().color).toEqual([1, 2, 3]);
    const sw = container.querySelectorAll('[data-pal="main"] button.sw');
    fireEvent.click(sw[0]!);
    fireEvent.click(sw[1]!);
    st().undo(); // only the second click
    expect(obj().color).toEqual([20, 20, 20]);
    // the outline picker coalesces under its own key, apart from the main one
    fireEvent.click(screen.getByLabelText(strings.shape.border));
    const outline = container.querySelector('input[data-custom="outline"]')!;
    fireEvent.change(picker, { target: { value: '#111111' } });
    fireEvent.change(outline, { target: { value: '#222222' } });
    fireEvent.change(outline, { target: { value: '#333333' } });
    st().undo();
    expect(obj().outlineColor).not.toEqual([0x33, 0x33, 0x33]);
    expect(obj().color).toEqual([0x11, 0x11, 0x11]);
  });

  it('the shape gallery closes after a pick, as legacy redrew the panel (#28)', () => {
    const { obj, container } = setup();
    const more = container.querySelector('details.more') as HTMLDetailsElement;
    more.open = true;
    // a category change keeps it open, so the person can keep looking
    fireEvent.click(screen.getByText(strings.shapeCats.holiday));
    expect(more.open).toBe(true);
    fireEvent.click(container.querySelector('details.more [data-kind]')!);
    expect(obj().kind).not.toBe('heart');
    expect(more.open).toBe(false);
  });

  it('Border and Filled checkboxes never leave the shape invisible', () => {
    const { obj, container } = setup();
    fireEvent.click(screen.getByLabelText(strings.shape.border));
    expect(obj().outline).toBe(true);
    expect(container.querySelector('[data-pal="outline"]')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(strings.shape.filled));
    expect(obj().filled).toBe(false);
    fireEvent.click(screen.getByLabelText(strings.shape.border));
    expect(obj().outline).toBe(false);
    expect(obj().filled).toBe(true);
  });

  it('width slider resizes, coalescing edits into one undo', () => {
    const { container, obj } = setup();
    fireEvent.change(container.querySelector('#pW')!, { target: { value: '50' } });
    fireEvent.change(container.querySelector('#pW')!, { target: { value: '60' } });
    expect(obj().w).toBe(60);
    st().undo();
    expect(obj().w).toBe(40);
  });

  it('Flip toggles flip and Delete removes the shape', () => {
    const { obj } = setup();
    fireEvent.click(screen.getByText(strings.acts.flip));
    expect(obj().flip).toBe(true);
    fireEvent.click(screen.getByText(strings.acts.del));
    expect(st().doc.objects).toHaveLength(0);
  });

  it('a custom shape has a Smooth curves checkbox', () => {
    const { obj, container } = setup({ kind: 'custom', pts: [[0, 0]], smooth: true });
    expect(container.querySelector('h3')).toHaveTextContent(strings.shape.custom);
    fireEvent.click(screen.getByLabelText(strings.shape.smooth));
    expect(obj().smooth).toBe(false);
  });
});
