import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { st } from './helpers';
import { DesignPanel } from '../../src/panels/DesignPanel';
import { useMachine } from '../../src/state/machine';
import { resetEditor, useEditor } from '../../src/state/store';
import { tuneSet, useTuneUI, useTuning } from '../../src/state/tuning';
import { strings } from '../../src/strings';

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  useTuning.setState({ tuning: {}, log: {}, canUndo: false });
  useMachine.setState({ machine: null });
  resetEditor();
});

describe('DesignPanel', () => {
  it('shows the title, the five hoops with inches and the fabric select', () => {
    const { container } = render(<DesignPanel />);
    expect(screen.getByText(strings.design.title).tagName).toBe('H3');
    const hoops = [...container.querySelectorAll('button.hoopbtn')];
    expect(hoops).toHaveLength(5);
    expect(hoops[2]).toHaveTextContent(strings.hoops.oval);
    expect(hoops[2]).toHaveTextContent(strings.design.hoopUnit('5.7', '10.0'));
    expect(container.querySelector('.hoopbtn.on')).toHaveTextContent(strings.hoops.medium);
    expect(container.querySelectorAll('#dFabric option')).toHaveLength(4);
    expect(screen.getByText(strings.design.done)).toBeInTheDocument();
  });

  it('#dFabric marks a tuned fabric', () => {
    tuneSet('woven', { pull: 0.35 }, 'test');
    const { container } = render(<DesignPanel />);
    expect(container.querySelector('#dFabric option[value="woven"]')!.textContent).toBe(
      strings.fabrics.woven + strings.tune.tunedMark,
    );
    expect(container.querySelector('#dFabric option[value="knit"]')!.textContent).toBe(
      strings.fabrics.knit,
    );
  });

  it('the Large oval button changes the hoop and is undoable', () => {
    render(<DesignPanel />);
    fireEvent.click(screen.getByText(strings.hoops.oval).closest('button')!);
    expect(st().doc.hoop).toBe('oval');
    st().undo();
    expect(st().doc.hoop).toBe('medium');
  });

  it('the fabric select changes doc.fabric', () => {
    const { container } = render(<DesignPanel />);
    fireEvent.change(container.querySelector('#dFabric')!, { target: { value: 'towel' } });
    expect(st().doc.fabric).toBe('towel');
    expect(screen.getByDisplayValue(strings.fabrics.towel)).toBeInTheDocument();
  });

  it('changing the fabric toasts the legacy message', () => {
    const { container } = render(<DesignPanel />);
    fireEvent.change(container.querySelector('#dFabric')!, { target: { value: 'woven' } });
    expect(st().toast?.text).toBe(strings.design.fabricToast(strings.fabrics.woven));
    fireEvent.change(container.querySelector('#dFabric')!, { target: { value: 'knit' } });
    expect(st().toast?.text).toBe('Stitches will be built for: t-shirt or stretchy knit.');
  });

  it('shows the machine row and a Change button that opens the dialog', () => {
    const { container } = render(<DesignPanel />);
    expect(container.textContent).toContain(strings.machine.row(strings.machines.bernina.label));
    fireEvent.click(container.querySelector('#changeMachine')!);
    expect(useEditor.getState().modal).toBe('machine');
  });

  it('lists the chosen machine hoops and follows a pick', () => {
    useMachine.setState({ machine: 'janome' });
    const { container } = render(<DesignPanel />);
    expect(container.querySelectorAll('button.hoopbtn')).toHaveLength(5);
    act(() => useMachine.setState({ machine: 'brother' }));
    expect(container.textContent).toContain(strings.machine.row(strings.machines.brother.label));
  });

  // #74: Singer no longer lists 260 x 150 mm, but a design already on it keeps it (R4).
  it('Singer keeps a design on the dropped 260 x 150 hoop, listed after its own hoop', () => {
    useMachine.setState({ machine: 'singer' });
    act(() => st().setHoop('150x260'));
    const { container } = render(<DesignPanel />);
    const ids = [...container.querySelectorAll<HTMLElement>('button.hoopbtn')].map(
      (b) => b.dataset.hoop,
    );
    expect(ids).toEqual(['100x100', '150x260']);
    expect(container.querySelector('.hoopbtn.on')).toHaveTextContent(strings.hoops['150x260']);
    fireEvent.click(container.querySelector('[data-hoop="100x100"]')!);
    expect(st().doc.hoop).toBe('100x100');
    expect(container.querySelectorAll('button.hoopbtn')).toHaveLength(1);
  });
});

describe('DesignPanel tune button', () => {
  it('#tuneBtn is enabled and opens the Dial in screen on Fix a problem for the design fabric', () => {
    act(() => st().setFabric('knit'));
    const { container } = render(<DesignPanel />);
    const b = container.querySelector<HTMLButtonElement>('button.bigbtn#tuneBtn')!;
    expect(b).toHaveTextContent(strings.design.tune);
    expect(b.disabled).toBe(false);
    fireEvent.click(b);
    expect(useEditor.getState().modal).toBe('tune');
    expect(useTuneUI.getState()).toMatchObject({ tab: 'fix', fabric: 'knit', back: null });
  });
});
