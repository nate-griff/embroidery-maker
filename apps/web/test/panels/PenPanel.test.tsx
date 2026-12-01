import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { st } from './helpers';
import { isShape } from '../../src/doc/model';
import { PenPanel } from '../../src/panels/PenPanel';
import { RightPanel } from '../../src/panels/RightPanel';
import { resetEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

afterEach(cleanup);
beforeEach(() => {
  resetEditor();
  st().setTool('pen');
});

const finish = () => screen.getByText(strings.shape.penFinish);
const place = (...pts: [number, number][]) =>
  act(() => pts.forEach(([x, y]) => st().addPenPoint(x, y)));

describe('PenPanel', () => {
  it('shows the title, tip, smooth box, buttons and colour', () => {
    const { container } = render(<PenPanel />);
    expect(screen.getByText(strings.shape.penTitle).tagName).toBe('H3');
    expect(container.querySelector('p.tip')).toHaveTextContent(
      strings.shape.penTipBefore + strings.shape.penTipBold,
    );
    expect(container.querySelector('p.tip b')).toHaveTextContent(strings.shape.penTipBold);
    expect(screen.getByLabelText(strings.shape.smooth)).toBeChecked();
    expect(screen.getByText(strings.shape.penUndo)).toBeDisabled();
    expect(container.querySelector('[data-pal="main"]')).toBeInTheDocument();
  });

  it('Finish is disabled with 2 points and enabled with 3', () => {
    render(<PenPanel />);
    place([0, 0], [10, 0]);
    expect(finish()).toBeDisabled();
    place([10, 10]);
    expect(finish()).toBeEnabled();
  });

  it('Finish adds one custom shape centred on the points and returns to select', () => {
    render(<PenPanel />);
    place([10, 20], [30, 20], [30, 60]);
    fireEvent.click(finish());
    expect(st().doc.objects).toHaveLength(1);
    const o = st().doc.objects[0]!;
    expect(isShape(o) && o.kind).toBe('custom');
    expect(o).toMatchObject({ x: 20, y: 40, w: 20, h: 40, smooth: true });
    expect(isShape(o) && o.pts).toEqual([
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
    ]);
    expect(st().tool).toBe('select');
    expect(st().pen).toEqual([]);
  });

  it('the Smooth curves box is remembered and used by Finish', () => {
    render(<PenPanel />);
    fireEvent.click(screen.getByLabelText(strings.shape.smooth));
    expect(st().penSmooth).toBe(false);
    place([0, 0], [10, 0], [10, 10]);
    fireEvent.click(finish());
    expect(st().doc.objects[0]).toMatchObject({ smooth: false });
  });

  it('Remove last point drops one point', () => {
    render(<PenPanel />);
    place([0, 0], [10, 0], [10, 10]);
    fireEvent.click(screen.getByText(strings.shape.penUndo));
    expect(st().pen).toEqual([
      [0, 0],
      [10, 0],
    ]);
  });

  it('Cancel clears the points and goes back to the shape tool', () => {
    render(<PenPanel />);
    place([0, 0], [10, 0]);
    fireEvent.click(screen.getByText(strings.shape.penCancel));
    expect(st().pen).toEqual([]);
    expect(st().tool).toBe('shape');
  });

  it('is the right panel for the pen tool, and the draw button on Add a shape opens it', () => {
    st().setTool('shape');
    const { container } = render(<RightPanel />);
    fireEvent.click(screen.getByText(strings.shape.draw));
    expect(st().tool).toBe('pen');
    expect(container.querySelector('h3')).toHaveTextContent(strings.shape.penTitle);
  });
});
