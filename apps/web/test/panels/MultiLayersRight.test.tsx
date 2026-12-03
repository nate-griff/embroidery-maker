import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { shapeObj, st, textObj } from './helpers';
import { LayersPanel } from '../../src/panels/LayersPanel';
import { LaterPanel } from '../../src/panels/LaterPanel';
import { MultiPanel } from '../../src/panels/MultiPanel';
import { RightPanel } from '../../src/panels/RightPanel';
import { bitmapObj } from '../canvas/bitmapObj';
import { newStitchesObj } from '../canvas/stitchesObj';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

afterEach(cleanup);
beforeEach(() => resetEditor());

const three = () => {
  const a = st().addObject(shapeObj({ x: -30 }));
  const b = st().addObject(shapeObj({ x: 0, kind: 'star' }));
  const c = st().addObject(textObj({ text: 'Top' }));
  return [a, b, c] as const;
};

describe('MultiPanel', () => {
  it('shows the count and the align grid', () => {
    const [a, b] = three();
    st().setSel([a, b]);
    const { container } = render(<MultiPanel />);
    expect(screen.getByText(strings.multi.title(2)).tagName).toBe('H3');
    expect(container.querySelectorAll('.grid3 .opt')).toHaveLength(6);
  });

  it('Delete them removes all selected in one undo step', () => {
    const [a, b] = three();
    st().setSel([a, b]);
    render(<MultiPanel />);
    fireEvent.click(screen.getByText(strings.multi.del));
    expect(st().doc.objects).toHaveLength(1);
    st().undo();
    expect(st().doc.objects).toHaveLength(3);
  });

  it('Left lines the picked things up on the leftmost edge', () => {
    const [a, b] = three();
    st().setSel([a, b]);
    render(<MultiPanel />);
    fireEvent.click(screen.getByText(strings.multi.left));
    const [p, q] = st().doc.objects;
    expect(p!.x - (p as { w: number }).w / 2).toBeCloseTo(q!.x - (q as { w: number }).w / 2, 3);
  });

  it('Bring to front and Unpick', () => {
    const [a, b] = three();
    st().setSel([a, b]);
    render(<MultiPanel />);
    fireEvent.click(screen.getByText(strings.multi.front));
    expect(
      st()
        .doc.objects.map((o) => o.id)
        .slice(-2),
    ).toEqual([a, b]);
    expect(st().toast?.text).toBe(strings.acts.toFront);
    fireEvent.click(screen.getByText(strings.multi.none));
    expect(st().multi).toEqual([]);
  });

  it('Copy duplicates them and Center moves them to the hoop centre', () => {
    const [a, b] = three();
    st().setSel([a, b]);
    render(<MultiPanel />);
    fireEvent.click(screen.getByText(strings.multi.center));
    const [p, q] = st().doc.objects;
    expect((p!.x + q!.x) / 2).toBeCloseTo(0, 3);
    fireEvent.click(screen.getByText(strings.multi.copy));
    expect(st().doc.objects).toHaveLength(5);
  });
});

describe('LayersPanel', () => {
  it('lists objects front-first with a name each', () => {
    three();
    const { container } = render(<LayersPanel />);
    const rows = [...container.querySelectorAll('.layer .lname')].map((n) => n.textContent);
    expect(rows).toEqual(['“Top”', strings.shapes.star, strings.shapes.heart]);
  });

  it('says so when empty', () => {
    render(<LayersPanel />);
    expect(screen.getByText(strings.layers.empty)).toBeInTheDocument();
  });

  it('lists a picture by its type label', () => {
    useEditor.getState().loadDoc({
      ...st().doc,
      objects: [bitmapObj(2, 2, [0, 1, -1, 1], { id: 9 })],
    });
    render(<LayersPanel />);
    expect(screen.getByText(strings.layers.bitmap)).toBeInTheDocument();
  });

  it('the hide button toggles hidden, undoably', () => {
    three();
    const { container } = render(<LayersPanel />);
    const hide = container.querySelector('[data-lhide]')!;
    expect(hide).toHaveAttribute('title', strings.layers.hide);
    fireEvent.click(hide);
    expect(st().doc.objects.at(-1)!.hidden).toBe(true);
    expect(container.querySelector('.layer.dim')).toBeInTheDocument();
    st().undo();
    expect(st().doc.objects.at(-1)!.hidden).toBeFalsy();
  });

  it('clicking a row selects it and returns to the Select tool', () => {
    const [a] = three();
    st().setTool('layers');
    const { container } = render(<LayersPanel />);
    fireEvent.click(container.querySelector(`[data-layer="${a}"]`)!);
    expect(st().sel).toBe(a);
    expect(st().tool).toBe('select');
  });

  it('ticking boxes picks several; Pick everything picks all visible', () => {
    const [a, b] = three();
    st().clearSel();
    st().setTool('layers');
    const { container } = render(<LayersPanel />);
    fireEvent.click(container.querySelector(`[data-lsel="${a}"]`)!);
    fireEvent.click(container.querySelector(`[data-lsel="${b}"]`)!);
    expect(st().multi.sort()).toEqual([a, b].sort());
    fireEvent.click(screen.getByText(strings.layers.pickAll));
    expect(st().multi).toHaveLength(3);
    expect(st().tool).toBe('select');
  });

  it('move up and down reorder; lock toggles', () => {
    const [a, b, c] = three();
    const { container } = render(<LayersPanel />);
    fireEvent.click(container.querySelector(`[data-lmove="up"][data-id="${a}"]`)!);
    expect(st().doc.objects.map((o) => o.id)).toEqual([b, a, c]);
    fireEvent.click(container.querySelector(`[data-lmove="down"][data-id="${a}"]`)!);
    expect(st().doc.objects.map((o) => o.id)).toEqual([a, b, c]);
    fireEvent.click(container.querySelector(`[data-llock="${a}"]`)!);
    expect((st().doc.objects[0] as { locked?: boolean }).locked).toBe(true);
  });
});

describe('LaterPanel and RightPanel', () => {
  it('the Brush tool shows the later panel with the Brush heading', () => {
    st().setTool('brush');
    render(<RightPanel />);
    expect(screen.getByText(strings.tools.brush).tagName).toBe('H3');
    expect(screen.getByText(strings.later.body)).toBeInTheDocument();
  });

  it('LaterPanel uses the tool heading', () => {
    render(<LaterPanel tool="bucket" />);
    expect(screen.getByText(strings.tools.bucket).tagName).toBe('H3');
  });

  it('picks the panel in legacy order', () => {
    const { container, rerender } = render(<RightPanel />);
    const title = () => container.querySelector('h3')?.textContent;
    expect(title()).toBe(strings.design.title);
    const [a, b, c] = three();
    st().setSel([c]);
    rerender(<RightPanel />);
    expect(title()).toBe(strings.text.title);
    st().setSel([a]);
    rerender(<RightPanel />);
    expect(title()).toBe(strings.shapes.heart);
    st().setSel([a, b]);
    rerender(<RightPanel />);
    expect(title()).toBe(strings.multi.title(2));
    st().setTool('layers');
    rerender(<RightPanel />);
    expect(title()).toBe(strings.layers.title);
    st().setTool('shape');
    rerender(<RightPanel />);
    expect(title()).toBe(strings.shape.addTitle);
    st().setTool('pen');
    rerender(<RightPanel />);
    expect(title()).toBe(strings.shape.penTitle);
  });

  it('shows an Unlock line for a locked selection', () => {
    const [a] = three();
    st().change(null, (d) => {
      (d.objects[0] as { locked?: boolean }).locked = true;
    });
    st().setSel([a]);
    render(<RightPanel />);
    fireEvent.click(screen.getByText(strings.panel.unlock));
    expect((st().doc.objects[0] as { locked?: boolean }).locked).toBe(false);
  });

  it('reflects the aside#panel element', () => {
    const { container } = render(<RightPanel />);
    expect(container.querySelector('aside.panel#panel')).toBeInTheDocument();
  });

  it('shows the palette colours a picture uses, up to four, in the layers list', () => {
    const palette: [number, number, number][] = [1, 2, 3, 4, 5, 6].map((n) => [n, n, n]);
    // colour 2 is in the palette but not in the picture
    st().addObject(bitmapObj(6, 1, [0, 1, 3, 4, 5, -1], { palette, id: 0 }));
    const { container } = render(<LayersPanel />);
    const sw = [...container.querySelectorAll('.layer .lsw i')] as HTMLElement[];
    expect(sw.map((i) => i.style.background)).toEqual([
      'rgb(1, 1, 1)',
      'rgb(2, 2, 2)',
      'rgb(4, 4, 4)',
      'rgb(5, 5, 5)',
    ]);
  });

  it('shows the first four thread colours of a stitch file in the layers list', () => {
    st().addObject(
      newStitchesObj({
        colors: [
          [1, 1, 1],
          [2, 2, 2],
          [3, 3, 3],
          [4, 4, 4],
          [5, 5, 5],
        ],
      }),
    );
    const { container } = render(<LayersPanel />);
    const sw = [...container.querySelectorAll('.layer .lsw i')] as HTMLElement[];
    expect(sw.map((i) => i.style.background)).toEqual([
      'rgb(1, 1, 1)',
      'rgb(2, 2, 2)',
      'rgb(3, 3, 3)',
      'rgb(4, 4, 4)',
    ]);
  });
});
