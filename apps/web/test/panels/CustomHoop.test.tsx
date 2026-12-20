import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { st } from './helpers';
import { DesignPanel } from '../../src/panels/DesignPanel';
import { CUSTOM_HOOP_IN, parseInches } from '../../src/panels/CustomHoop';
import { useMachine } from '../../src/state/machine';
import { resetEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  useMachine.setState({ machine: 'other' });
  resetEditor();
});

const type = (c: HTMLElement, w: string, h: string) => {
  fireEvent.click(c.querySelector('[data-hoop="custom"]')!);
  fireEvent.change(c.querySelector('#customW')!, { target: { value: w } });
  fireEvent.change(c.querySelector('#customH')!, { target: { value: h } });
};
const use = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('#customUse')!;

describe('parseInches', () => {
  it('reads numbers, commas and trims', () => {
    expect(parseInches('5,5')).toBe(5.5);
    expect(parseInches(' 8 ')).toBe(8);
  });
  it.each(['', '0', '-3', 'abc', '1e1', '0x10', '5.5.5', '5,5,5'])('%j is null', (s) => {
    expect(parseInches(s)).toBeNull();
  });
});

describe('CustomHoop', () => {
  it('sets a custom hoop in one undo step and shows it as the on button', () => {
    const { container } = render(<DesignPanel />);
    type(container, '5.5', '8');
    expect(use(container)).not.toBeDisabled();
    fireEvent.click(use(container));
    expect(st().doc.hoop).toBe('140x203');
    const on = container.querySelector('.hoopbtn.on')!;
    expect(on).toHaveTextContent(strings.hoopCustom.name);
    expect(on).toHaveTextContent(strings.design.hoopUnit('5.5', '8.0'));
    st().undo();
    expect(st().doc.hoop).toBe('medium');
  });

  it('takes a comma as the decimal point in the boxes', () => {
    const { container } = render(<DesignPanel />);
    type(container, '5,5', '8');
    expect(container.querySelector<HTMLInputElement>('#customW')!.value).toBe('5,5');
    fireEvent.click(use(container));
    expect(st().doc.hoop).toBe('140x203');
  });

  it('says whether the size boxes are open', () => {
    const { container } = render(<DesignPanel />);
    const btn = container.querySelector('[data-hoop="custom"]')!;
    expect(btn).toHaveAttribute('aria-expanded', 'false');
    expect(btn).toHaveAttribute('aria-controls', 'customHoop');
    fireEvent.click(btn);
    expect(btn).toHaveAttribute('aria-expanded', 'true');
    expect(container.querySelector('#customHoop')).not.toBeNull();
  });

  it('stands a landscape size upright', () => {
    const { container } = render(<DesignPanel />);
    type(container, '8', '5');
    fireEvent.click(use(container));
    expect(st().doc.hoop).toBe('127x203');
  });

  it('the hint and the check agree: 1.2 and 19.7 in are taken, 1.18 and 19.75 are not (#126)', () => {
    expect(CUSTOM_HOOP_IN).toEqual([1.2, 19.7]);
    const { container } = render(<DesignPanel />);
    type(container, '1.2', '19.7');
    expect(container.querySelector('#customHoop')).toHaveTextContent(
      strings.hoopCustom.limits(1.2, 19.7),
    );
    expect(use(container)).not.toBeDisabled();
    fireEvent.click(use(container));
    expect(st().doc.hoop).toBe('30x500');
    const retype = (w: string, h: string) => {
      fireEvent.change(container.querySelector('#customW')!, { target: { value: w } });
      fireEvent.change(container.querySelector('#customH')!, { target: { value: h } });
    };
    retype('1.18', '5');
    expect(use(container)).toBeDisabled();
    retype('5', '19.75');
    expect(use(container)).toBeDisabled();
  });

  it.each([
    ['1', '5'],
    ['25', '5'],
    ['', '5'],
    ['5', ''],
  ])('disables Use for %j by %j', (w, h) => {
    const { container } = render(<DesignPanel />);
    type(container, w, h);
    expect(use(container)).toBeDisabled();
  });

  it('prefills the current hoop in inches', () => {
    const { container } = render(<DesignPanel />);
    fireEvent.click(container.querySelector('[data-hoop="custom"]')!);
    expect(container.querySelector<HTMLInputElement>('#customW')!.value).toBe('3.9');
    expect(container.querySelector<HTMLInputElement>('#customH')!.value).toBe('5.1');
  });

  it('is absent on other machines', () => {
    useMachine.setState({ machine: 'bernina' });
    const { container } = render(<DesignPanel />);
    expect(container.querySelector('[data-hoop="custom"]')).toBeNull();
  });
});
