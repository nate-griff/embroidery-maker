import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { st } from './helpers';
import { PaintPanels } from '../../src/panels/PaintPanels';
import { RightPanel } from '../../src/panels/RightPanel';
import { resetEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

afterEach(cleanup);
beforeEach(() => resetEditor());

describe('PaintPanels', () => {
  it('Brush: legacy title, tip, colour, size slider 1.5 to 20 and the thin-line note', () => {
    st().setTool('brush');
    const { container } = render(<RightPanel />);
    expect(container.querySelector('h3')).toHaveTextContent(strings.tools.brush);
    expect(container.querySelector('p.tip')).toHaveTextContent(
      'Draw right on the hoop. Afterwards, use Select to move or resize your drawing.',
    );
    expect(container.querySelector('p.tip b')).toHaveTextContent('Select');
    expect(container.querySelector('[data-pal="main"]')).toBeInTheDocument();
    expect(screen.getByText('Brush size').tagName).toBe('H4');
    const r = container.querySelector<HTMLInputElement>('#pBrush')!;
    expect([r.min, r.max, r.step, r.value]).toEqual(['1.5', '20', '0.5', '5']);
    expect(container.querySelector('#pBrushOut')).toHaveTextContent('5 mm');
    expect(container.querySelector('p.tip.small')).toHaveTextContent(
      'Lines thinner than about 2 mm may not stitch well.',
    );
    fireEvent.change(r, { target: { value: '7.5' } });
    expect(st().brush).toBe(7.5);
    expect(container.querySelector('#pBrushOut')).toHaveTextContent('7.5 mm');
  });

  it('Brush: a palette pick sets the colour', () => {
    st().setTool('brush');
    const { container } = render(<PaintPanels tool="brush" />);
    fireEvent.click(container.querySelector('[data-pal="main"] .sw')!);
    expect(st().color).toEqual([20, 20, 20]);
  });

  it('Eraser: legacy title, tip, size slider 2 to 40 and the Select note', () => {
    st().setTool('eraser');
    const { container } = render(<RightPanel />);
    expect(container.querySelector('h3')).toHaveTextContent(strings.tools.eraser);
    expect(container.querySelector('p.tip')).toHaveTextContent(
      'Rub over a picture or drawing to erase part of it.',
    );
    expect(screen.getByText('Eraser size').tagName).toBe('H4');
    const r = container.querySelector<HTMLInputElement>('#pEraser')!;
    expect([r.min, r.max, r.step, r.value]).toEqual(['2', '40', '1', '8']);
    expect(container.querySelector('#pEraserOut')).toHaveTextContent('8 mm');
    expect(container.querySelector('p.tip.small')).toHaveTextContent(
      'To remove words or shapes, click them with Select and press Delete.',
    );
    expect(container.querySelector('p.tip.small b')).toHaveTextContent('Select');
    fireEvent.change(r, { target: { value: '12' } });
    expect(st().eraser).toBe(12);
  });

  it('Paint bucket: Fill with color and Erase, each with its own tip', () => {
    st().setTool('bucket');
    const { container } = render(<RightPanel />);
    expect(container.querySelector('h3')).toHaveTextContent(strings.tools.bucket);
    expect(screen.getByText('Fill with color')).toHaveClass('on');
    expect(screen.getByText('Erase')).not.toHaveClass('on');
    expect(container.querySelector('p.tip')).toHaveTextContent(
      'Pick a color, then click any area of a picture, drawing, shape or words to fill it with that color.',
    );
    expect(container.querySelector('[data-pal="main"]')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Erase'));
    expect(st().bucketMode).toBe('erase');
    expect(screen.getByText('Erase')).toHaveClass('on');
    expect(container.querySelector('p.tip')).toHaveTextContent(
      'Click any area of a picture or drawing to erase that whole area. Clicking a shape removes its fill (or the shape); clicking words removes them.',
    );
    expect(container.querySelector('[data-pal="main"]')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Fill with color'));
    expect(st().bucketMode).toBe('fill');
  });
});
