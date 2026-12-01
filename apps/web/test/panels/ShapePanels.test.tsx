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
