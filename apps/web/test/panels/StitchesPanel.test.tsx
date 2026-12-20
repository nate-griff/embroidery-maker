import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { st } from './helpers';
import { StitchesPanel } from '../../src/panels/StitchesPanel';
import { RightPanel } from '../../src/panels/RightPanel';
import type { StitchesObject } from '../../src/doc/model';
import { resetEditor } from '../../src/state/store';
import { strings } from '../../src/strings';
import { newStitchesObj } from '../canvas/stitchesObj';
import { applyColor } from '../../src/panels/objectActions';

afterEach(cleanup);
beforeEach(() => resetEditor());

const setup = () => {
  const id = st().addObject(newStitchesObj({ scale: 1 }));
  const obj = () => st().doc.objects.find((q) => q.id === id) as StitchesObject;
  return { id, obj };
};

describe('StitchesPanel', () => {
  it('is titled by the file name and says what is in it', () => {
    const { id } = setup();
    const { container } = render(<StitchesPanel id={id} />);
    expect(container.querySelector('h3')).toHaveTextContent('Rose.dst');
    expect(container.querySelector('p.tip.small')).toHaveTextContent(strings.stitchFile.info(5, 2));
    expect(container.querySelectorAll('button.chip[data-chip]')).toHaveLength(2);
    expect(screen.getByText(strings.stitchFile.chipTip)).toBeInTheDocument();
  });

  it('is shown by RightPanel for a selected stitches object', () => {
    setup();
    render(<RightPanel />);
    expect(screen.getByText('Rose.dst').tagName).toBe('H3');
  });

  it('a picked chip then a palette colour recolours that colour only, in one undo step', () => {
    const { id, obj } = setup();
    const { container } = render(<StitchesPanel id={id} />);
    fireEvent.click(container.querySelector('[data-chip="1"]')!);
    expect(screen.getByText(strings.stitchFile.pickTip)).toBeInTheDocument();
    fireEvent.click(container.querySelectorAll('[data-pal="chip"] button.sw')[0]!);
    expect(obj().colors).toEqual([
      [200, 30, 40],
      [20, 20, 20],
    ]);
    expect(container.querySelector('[data-chip="1"]')).toHaveClass('on');
    st().undo();
    expect(obj().colors[1]).toEqual([20, 80, 200]);
  });

  it('a main palette colour pick leaves a selected stitches object alone (#80)', () => {
    const { id, obj } = setup();
    expect(st().sel).toBe(id);
    const doc = st().doc;
    applyColor('main', [1, 2, 3], false);
    // The pen colour changes, but no stray `color` key lands on the stitches (and no replan).
    expect(st().color).toEqual([1, 2, 3]);
    expect(st().doc).toBe(doc);
    expect(obj()).not.toHaveProperty('color');
  });

  it('warns about the size only beyond 20% either way', () => {
    const { id, obj } = setup();
    const { container } = render(<StitchesPanel id={id} />);
    const slider = container.querySelector('#pScale')!;
    const warn = () => container.querySelector('#pScaleWarn') as HTMLElement;
    expect(warn().hidden).toBe(true);
    fireEvent.change(slider, { target: { value: '150' } });
    expect(obj().scale).toBe(1.5);
    expect(warn().hidden).toBe(false);
    expect(warn()).toHaveTextContent(strings.stitchFile.scaleWarn);
    fireEvent.change(slider, { target: { value: '110' } });
    expect(warn().hidden).toBe(true);
  });
});
