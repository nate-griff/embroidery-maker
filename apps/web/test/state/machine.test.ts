import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MACHINES } from '../../src/data/machines';
import {
  FMT_KEY,
  MACHINE_KEY,
  chooseMachine,
  machineOrDefault,
  readFormat,
  useMachine,
  writeFormat,
} from '../../src/state/machine';
import { resetEditor, useEditor } from '../../src/state/store';

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  useMachine.setState({ machine: null });
  resetEditor();
});

describe('machine store', () => {
  it('defaults to bernina and exp', () => {
    expect(machineOrDefault()).toBe('bernina');
    expect(readFormat()).toBe('exp');
  });

  it('on an empty design sets the default hoop, stores the machine and format', () => {
    chooseMachine('brother');
    expect(useEditor.getState().doc.hoop).toBe('130x180');
    expect(useMachine.getState().machine).toBe('brother');
    expect(localStorage.getItem(MACHINE_KEY)).toBe('brother');
    expect(readFormat()).toBe('pes');
    expect(machineOrDefault()).toBe('brother');
  });

  it('keeps the hoop and adds no undo step on a design with objects', () => {
    const s = useEditor.getState();
    s.setHoop('jumbo');
    s.addObjects([
      {
        type: 'shape',
        x: 0,
        y: 0,
        rot: 0,
        kind: 'circle',
        w: 20,
        h: 20,
        color: [1, 2, 3],
        filled: true,
        outline: false,
        outlineColor: [0, 0, 0],
        outlineW: 1.5,
      },
    ]);
    const before = useEditor.getState().doc;
    chooseMachine('brother');
    expect(useEditor.getState().doc).toBe(before);
    expect(useEditor.getState().doc.hoop).toBe('jumbo');
    useEditor.getState().undo();
    expect(useEditor.getState().doc.objects).toHaveLength(0);
    expect(useEditor.getState().doc.hoop).toBe('jumbo');
  });

  it("leaves an empty design alone when its hoop is already the machine's", () => {
    chooseMachine('janome');
    useEditor.getState().setHoop('230x230');
    chooseMachine('janome');
    expect(useEditor.getState().doc.hoop).toBe('230x230');
  });

  it('choosing again resets the format', () => {
    chooseMachine('janome');
    writeFormat('dst');
    expect(readFormat()).toBe('dst');
    chooseMachine('janome');
    expect(readFormat()).toBe(MACHINES.janome.format);
  });

  it('reads an unknown stored machine as null', async () => {
    localStorage.setItem(MACHINE_KEY, 'toaster');
    vi.resetModules();
    const m = await import('../../src/state/machine');
    expect(m.useMachine.getState().machine).toBeNull();
  });

  it('falls back to the machine format for a bad stored format', () => {
    chooseMachine('singer');
    localStorage.setItem(FMT_KEY, 'zzz');
    expect(readFormat()).toBe('xxx');
  });

  it('still updates the store when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('private');
    });
    expect(() => chooseMachine('viking')).not.toThrow();
    expect(useMachine.getState().machine).toBe('viking');
  });
});
