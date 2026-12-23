import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MACHINES } from '../../src/data/machines';
import {
  FMT_KEY,
  LIMITS_KEY,
  MACHINE_KEY,
  chooseMachine,
  machineOrDefault,
  normalizeLimits,
  typedLimit,
  overLimits,
  readFormat,
  setLimits,
  useLimits,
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

  // #74: Singer dropped its 260 x 150 hoop; choosing Singer never moves a design already on it.
  it('choosing Singer keeps a design with objects on 260 x 150, and moves only an empty one', () => {
    const s = useEditor.getState();
    s.setHoop('150x260');
    chooseMachine('singer');
    expect(useEditor.getState().doc.hoop).toBe('100x100');
    useEditor.getState().setHoop('150x260');
    useEditor.getState().addObjects([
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
    chooseMachine('singer');
    expect(useEditor.getState().doc.hoop).toBe('150x260');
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

  it('Singer saves .VP3 (the SE9150 to SE9185 load only .VP3) and .XXX can still be picked', () => {
    chooseMachine('singer');
    expect(readFormat()).toBe('vp3');
    writeFormat('xxx');
    expect(readFormat()).toBe('xxx');
  });

  it('falls back to the machine format for a bad stored format', () => {
    chooseMachine('janome');
    localStorage.setItem(FMT_KEY, 'zzz');
    expect(readFormat()).toBe('jef');
  });

  it('still updates the store when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('private');
    });
    expect(() => chooseMachine('viking')).not.toThrow();
    expect(useMachine.getState().machine).toBe('viking');
  });
});

describe('machine limits (R13b)', () => {
  it('normalizeLimits keeps valid whole numbers', () => {
    const ok = { maxStitches: 50000, maxColors: 12 };
    expect(normalizeLimits(ok)).toEqual(ok);
    expect(normalizeLimits({ maxStitches: 1000, maxColors: 1 })).toEqual({
      maxStitches: 1000,
      maxColors: 1,
    });
    expect(normalizeLimits({ maxStitches: 1_000_000, maxColors: 99 })).toEqual({
      maxStitches: 1_000_000,
      maxColors: 99,
    });
  });

  it('normalizeLimits drops anything invalid', () => {
    for (const bad of [0, -5, 2.5, '12', NaN, Infinity, 999, 1_000_001, 100, null, undefined]) {
      expect(normalizeLimits({ maxStitches: bad, maxColors: bad })).toEqual({});
    }
    expect(normalizeLimits({ maxColors: 12 })).toEqual({ maxColors: 12 });
  });

  it('typedLimit reads plain digits only (#81)', () => {
    expect(typedLimit('')).toBeUndefined();
    expect(typedLimit('  ')).toBeUndefined();
    expect(typedLimit('5000')).toBe(5000);
    expect(typedLimit(' 12 ')).toBe(12);
    for (const bad of ['1e3', '0x10', '2.5', '-5', '1,000', 'abc'])
      expect(typedLimit(bad)).toBeNaN();
  });

  it('normalizeLimits gives {} for null, strings and arrays', () => {
    expect(normalizeLimits(null)).toEqual({});
    expect(normalizeLimits('x')).toEqual({});
    expect(normalizeLimits([1, 2])).toEqual({});
  });

  it('setLimits stores valid values, drops the rest, and reads back', () => {
    setLimits({ maxStitches: 30000, maxColors: 0 });
    expect(useLimits.getState().limits).toEqual({ maxStitches: 30000 });
    expect(JSON.parse(localStorage.getItem(LIMITS_KEY)!)).toEqual({ maxStitches: 30000 });
  });

  it('reads stored limits on load and survives garbage JSON', async () => {
    localStorage.setItem(LIMITS_KEY, JSON.stringify({ maxStitches: 20000, maxColors: 8 }));
    vi.resetModules();
    let m = await import('../../src/state/machine');
    expect(m.useLimits.getState().limits).toEqual({ maxStitches: 20000, maxColors: 8 });
    localStorage.setItem(LIMITS_KEY, '{nope');
    vi.resetModules();
    m = await import('../../src/state/machine');
    expect(m.useLimits.getState().limits).toEqual({});
  });

  it('setLimits survives localStorage.setItem throwing', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('private');
    });
    expect(() => setLimits({ maxColors: 5 })).not.toThrow();
    expect(useLimits.getState().limits).toEqual({ maxColors: 5 });
  });

  it('overLimits reports only what is exceeded', () => {
    expect(overLimits(12000, 3, { maxStitches: 10000 })).toEqual({ stitches: [12000, 10000] });
    expect(overLimits(10000, 3, { maxStitches: 10000, maxColors: 3 })).toEqual({});
    expect(overLimits(5, 9, { maxColors: 8 })).toEqual({ colors: [9, 8] });
    expect(overLimits(99999, 99, {})).toEqual({});
  });
});
