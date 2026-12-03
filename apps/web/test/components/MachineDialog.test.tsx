import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DesignPanel } from '../../src/panels/DesignPanel';
import { MachineDialog } from '../../src/components/MachineDialog';
import { MACHINE_IDS, MACHINES } from '../../src/data/machines';
import { MACHINE_KEY, useMachine } from '../../src/state/machine';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const pick = (id: string) => fireEvent.click(q(`button.machinebtn[data-machine="${id}"]`)!);

beforeEach(() => {
  localStorage.clear();
  useMachine.setState({ machine: null });
  resetEditor();
});
afterEach(cleanup);

describe('MachineDialog', () => {
  it('shows on a first run, with a button per machine and the tip', () => {
    render(<MachineDialog />);
    const m = q('#machineModal')!;
    expect(m).toHaveClass('modal');
    expect(m.querySelector('h2')).toHaveTextContent(strings.machine.title);
    expect(m.textContent).toContain(strings.machine.tip);
    const btns = [...m.querySelectorAll('button.opt.machinebtn')];
    expect(btns).toHaveLength(MACHINE_IDS.length);
    expect(q('[data-machine="brother"]')).toHaveTextContent(strings.machines.brother.label);
    expect(q('[data-machine="brother"]')).toHaveTextContent(strings.machines.brother.saves);
    expect(m.querySelector('.x')).toHaveAttribute('aria-label', strings.exp.close);
  });

  it('is absent when a machine is stored', () => {
    useMachine.setState({ machine: 'janome' });
    render(<MachineDialog />);
    expect(q('#machineModal')).toBeNull();
  });

  it('picking Brother stores it, closes, and the Design panel shows its four hoops', () => {
    render(
      <>
        <DesignPanel />
        <MachineDialog />
      </>,
    );
    pick('brother');
    expect(localStorage.getItem(MACHINE_KEY)).toBe('brother');
    expect(q('#machineModal')).toBeNull();
    const hoops = [...document.querySelectorAll('button.hoopbtn')];
    expect(hoops).toHaveLength(4);
    expect(document.querySelector('.hoopbtn.on')).toHaveTextContent(strings.hoops['130x180']);
    expect(document.querySelector('.hoopbtn.on')).toHaveTextContent('5.1 × 7.1');
  });

  it('x on the first run stores bernina; Escape does too', () => {
    render(<MachineDialog />);
    fireEvent.click(q('.x')!);
    expect(localStorage.getItem(MACHINE_KEY)).toBe('bernina');
    expect(q('#machineModal')).toBeNull();
    cleanup();
    localStorage.clear();
    useMachine.setState({ machine: null });
    render(<MachineDialog />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(localStorage.getItem(MACHINE_KEY)).toBe('bernina');
  });

  it('Change opens it with the current machine on; x then only closes', () => {
    useMachine.setState({ machine: 'janome' });
    render(
      <>
        <DesignPanel />
        <MachineDialog />
      </>,
    );
    expect(q('#machineModal')).toBeNull();
    fireEvent.click(q('#changeMachine')!);
    expect(q('#machineModal')).not.toBeNull();
    expect(q('[data-machine="janome"]')).toHaveClass('on');
    expect(q('[data-machine="bernina"]')).not.toHaveClass('on');
    fireEvent.click(q('#machineModal .x')!);
    expect(q('#machineModal')).toBeNull();
    expect(useMachine.getState().machine).toBe('janome');
    expect(useEditor.getState().modal).toBeNull();
  });

  it('on a jumbo design, picking Brother keeps Jumbo as a fifth hoop, on', () => {
    useEditor.getState().setHoop('jumbo');
    useEditor.getState().change(null, (d) => {
      d.objects.push({
        id: 1,
        type: 'shape',
        kind: 'circle',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        rot: 0,
        flip: false,
        color: [0, 0, 0],
        fill: true,
      } as never);
    });
    render(
      <>
        <DesignPanel />
        <MachineDialog />
      </>,
    );
    act(() => pick('brother'));
    expect(document.querySelectorAll('button.hoopbtn')).toHaveLength(5);
    expect(document.querySelector('.hoopbtn.on')).toHaveTextContent(strings.hoops.jumbo);
  });

  it('keeps its buttons within a 375px container', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/app.css'), 'utf8');
    const rules = css.match(/[^}]*machine[^{]*\{[^}]*\}/g) ?? [];
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) {
      for (const m of r.matchAll(/min-width:\s*(\d+)px/g))
        expect(Number(m[1])).toBeLessThanOrEqual(375);
    }
    expect(MACHINES.bernina.id).toBe('bernina');
  });
});
