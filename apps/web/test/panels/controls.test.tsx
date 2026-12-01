import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { colorName } from '../../src/components/colorName';
import { Palette, Seg, ShapeGallery, Slider } from '../../src/components/controls';
import { COLORS } from '../../src/doc/model';
import { BASIC_OLD, SH } from '../../src/canvas/shapes';
import { strings } from '../../src/strings';

afterEach(cleanup);

describe('Palette', () => {
  it('shows the 28 swatches and a custom colour input, marking the current one', () => {
    const { container } = render(<Palette name="main" value={COLORS[7]!} onPick={() => {}} />);
    expect(container.querySelectorAll('button.sw')).toHaveLength(28);
    expect(container.querySelectorAll('button.sw.on')).toHaveLength(1);
    expect(container.querySelector('label.sw.custom')).not.toHaveClass('on');
    expect(container.querySelector('input[type="color"]')).toBeInTheDocument();
    expect(container.querySelector('button.sw')).toHaveAttribute('title', 'black');
  });

  it('marks the custom swatch when the colour is not in the list', () => {
    const { container } = render(<Palette name="main" value={[1, 2, 3]} onPick={() => {}} />);
    expect(container.querySelectorAll('button.sw.on')).toHaveLength(0);
    expect(container.querySelector('label.sw.custom')).toHaveClass('on');
  });

  it('reports swatch clicks and picker input (as a picker drag)', () => {
    const onPick = vi.fn();
    const { container } = render(<Palette name="main" value={COLORS[0]!} onPick={onPick} />);
    fireEvent.click(container.querySelectorAll('button.sw')[3]!);
    expect(onPick).toHaveBeenLastCalledWith(COLORS[3], false);
    fireEvent.change(container.querySelector('input[type="color"]')!, {
      target: { value: '#102030' },
    });
    expect(onPick).toHaveBeenLastCalledWith([16, 32, 48], true);
  });

  it('mini makes the compact palette', () => {
    const { container } = render(<Palette name="o" mini value={COLORS[0]!} onPick={() => {}} />);
    expect(container.querySelector('.pal')).toHaveClass('mini');
  });
});

describe('colorName', () => {
  it('finds the nearest named colour', () => {
    expect(colorName([200, 30, 40])).toBe('red');
    expect(colorName([250, 250, 250])).toBe('white');
  });
});

describe('Slider', () => {
  it('renders heading, range input and output, and reports changes as numbers', () => {
    const onInput = vi.fn();
    const { container } = render(
      <Slider
        id="pRot"
        label="Turn"
        min={-180}
        max={180}
        step={1}
        value={5}
        out="5°"
        onInput={onInput}
      />,
    );
    expect(screen.getByText('Turn').tagName).toBe('H4');
    const r = container.querySelector('#pRot') as HTMLInputElement;
    expect(r).toHaveAttribute('type', 'range');
    expect(container.querySelector('#pRotOut')).toHaveTextContent('5°');
    fireEvent.change(r, { target: { value: '40' } });
    expect(onInput).toHaveBeenCalledWith(40);
  });
});

describe('Seg', () => {
  it('marks the current option and reports clicks', () => {
    const onChange = vi.fn();
    const { container } = render(
      <Seg
        options={[
          ['a', 'Alpha'],
          ['b', 'Beta'],
        ]}
        value="b"
        onChange={onChange}
      />,
    );
    expect(container.querySelector('.seg')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toHaveClass('opt', 'on');
    fireEvent.click(screen.getByText('Alpha'));
    expect(onChange).toHaveBeenCalledWith('a');
  });
});

describe('ShapeGallery', () => {
  it('lists the category tabs and the basic shapes with SVG previews', () => {
    const onPick = vi.fn();
    const onCat = vi.fn();
    const { container } = render(
      <ShapeGallery active={null} cat="basic" onCat={onCat} onPick={onPick} />,
    );
    expect(container.querySelectorAll('.cats .opt')).toHaveLength(5);
    expect(container.querySelector('.cats .opt.on')).toHaveTextContent(strings.shapeCats.basic);
    const basics = BASIC_OLD.length + Object.values(SH).filter((s) => s.cat === 'basic').length;
    expect(container.querySelectorAll('.shapebtn')).toHaveLength(basics);
    expect(container.querySelectorAll('.shapebtn svg')).toHaveLength(basics);
    fireEvent.click(screen.getByText(strings.shapeCats.holiday));
    expect(onCat).toHaveBeenCalledWith('holiday');
    fireEvent.click(screen.getByTitle(strings.shapes.heart));
    expect(onPick).toHaveBeenCalledWith('heart');
  });

  it('marks the active shape', () => {
    const { container } = render(
      <ShapeGallery active="heart" cat="basic" onCat={() => {}} onPick={() => {}} />,
    );
    expect(container.querySelector('.shapebtn.on')).toHaveAttribute('data-kind', 'heart');
  });
});
