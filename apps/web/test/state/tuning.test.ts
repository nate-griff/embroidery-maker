import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strings } from '../../src/strings';
import {
  MAX_UNDO,
  TUNING_KEY,
  localStamp,
  tuneCode,
  tuneReset,
  tuneSet,
  tuneUndo,
  tunePaste,
  useTuning,
} from '../../src/state/tuning';

const stored = () => JSON.parse(localStorage.getItem(TUNING_KEY) ?? 'null');
const code = (tune: unknown, prefix = 'EMT2:') => {
  const bytes = new TextEncoder().encode(
    JSON.stringify({ tune, app: 'Embroidery Maker', at: 'x' }),
  );
  return prefix + btoa(String.fromCharCode(...bytes));
};

beforeEach(() => {
  vi.restoreAllMocks();
  while (tuneUndo()) {
    /* drain the session undo stack */
  }
  useTuning.setState({ tuning: {}, log: {}, canUndo: false });
  localStorage.clear();
});

describe('tuneSet', () => {
  it('stores values and a log line in legacy shape', () => {
    const lines = tuneSet('woven', { pull: 0.35 }, 'Fabric shows');
    expect(lines).toHaveLength(1);
    const s = stored();
    expect(s.woven.v).toEqual({ pull: 0.35 });
    expect(s.woven.log).toHaveLength(1);
    expect(s.woven.log[0].d).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d$/);
    expect(s.woven.log[0].what).toBe(`Fabric shows: ${lines[0]}`);
  });

  it('does nothing when the value is already in use', () => {
    expect(tuneSet('woven', { pull: 0.25 }, 'x')).toEqual([]);
    expect(localStorage.getItem(TUNING_KEY)).toBeNull();
  });

  it('clamps and keeps the last 40 log lines', () => {
    tuneSet('woven', { pull: 5 }, 'x');
    expect(stored().woven.v.pull).toBe(0.8);
    for (let i = 0; i < 41; i++) tuneSet('woven', { pull: i % 2 ? 0.3 : 0.4 }, 'x');
    expect(useTuning.getState().log.woven).toHaveLength(40);
  });

  it('still updates the store when storage refuses writes', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    tuneSet('woven', { pull: 0.35 }, 'x');
    expect(useTuning.getState().tuning.woven).toEqual({ pull: 0.35 });
  });

  it('never reads the legacy key', async () => {
    localStorage.setItem(
      'embroideryMaker.tune',
      JSON.stringify({ woven: { v: { pull: 0.5 }, log: [] } }),
    );
    vi.resetModules();
    const fresh = await import('../../src/state/tuning');
    expect(fresh.useTuning.getState().tuning).toEqual({});
  });

  it('starts empty when what is stored under its key is not JSON', async () => {
    localStorage.setItem(TUNING_KEY, '{"woven": {"v": {"pull": 0.5}');
    vi.resetModules();
    const fresh = await import('../../src/state/tuning');
    expect(fresh.useTuning.getState().tuning).toEqual({});
    expect(fresh.useTuning.getState().log).toEqual({});
  });
});

describe('undo and reset', () => {
  it('undoes a set and clears canUndo', () => {
    tuneSet('woven', { pull: 0.35 }, 'x');
    tuneSet('woven', { pull: 0.4 }, 'x');
    expect(useTuning.getState().canUndo).toBe(true);
    expect(tuneUndo()).toBe(true);
    expect(useTuning.getState().tuning.woven).toEqual({ pull: 0.35 });
    tuneUndo();
    expect(useTuning.getState().tuning).toEqual({});
    expect(useTuning.getState().canUndo).toBe(false);
    expect(tuneUndo()).toBe(false);
  });

  it('resets one fabric, undoably', () => {
    tuneSet('woven', { pull: 0.35 }, 'x');
    tuneSet('knit', { pull: 0.1 }, 'x');
    expect(tuneReset('woven')).toEqual([strings.tune.result.reset('Woven')]);
    expect(useTuning.getState().tuning.woven).toBeUndefined();
    expect(useTuning.getState().tuning.knit).toBeDefined();
    tuneUndo();
    expect(useTuning.getState().tuning.woven).toEqual({ pull: 0.35 });
    expect(tuneReset('towel')).toEqual([]);
  });

  it(`goes back at most ${MAX_UNDO} steps`, () => {
    for (let i = 0; i < MAX_UNDO + 5; i++) tuneSet('woven', { pull: i % 2 ? 0.3 : 0.4 }, 'x');
    let undone = 0;
    while (tuneUndo()) undone++;
    expect(undone).toBe(MAX_UNDO);
    // the oldest steps are the ones let go: the first five sets (the last of them 0.4) stay
    expect(useTuning.getState().tuning.woven).toEqual({ pull: 0.4 });
  });
});

describe('settings code', () => {
  it('round-trips and adds one log line per fabric', () => {
    tuneSet('woven', { pull: 0.35 }, 'x');
    tuneSet('knit', { pull: 0.1 }, 'x');
    const c = tuneCode();
    expect(c.startsWith('EMT2:')).toBe(true);
    const before = useTuning.getState();
    const out = tunePaste(c);
    expect(out).toEqual([strings.tune.result.loaded('Woven, T-shirt or stretchy knit')]);
    const after = useTuning.getState();
    expect(after.tuning).toEqual(before.tuning);
    expect(after.log.woven).toHaveLength(2);
    expect(after.log.woven?.[1]?.what).toBe(strings.tune.why.pasted);
    expect(after.log.knit).toHaveLength(2);
    expect(stored()).toEqual({
      woven: { v: { pull: 0.35 }, log: after.log.woven },
      knit: { v: { pull: 0.1 }, log: after.log.knit },
    });
  });

  it('keeps a fabric listed in the code with no values, with the pasted line', () => {
    const out = tunePaste(code({ knit: { v: {}, log: [] } }));
    expect(out).toEqual([strings.tune.result.loaded('T-shirt or stretchy knit')]);
    expect(useTuning.getState().tuning).toEqual({});
    expect(useTuning.getState().log.knit?.map((e) => e.what)).toEqual([strings.tune.why.pasted]);
    expect(stored()).toEqual({ knit: { v: {}, log: useTuning.getState().log.knit } });
  });

  it('cleans values and drops unknown fabrics', () => {
    tunePaste(code({ woven: { v: { pull: 5 }, log: [] }, silk: { v: { pull: 0.3 }, log: [] } }));
    expect(useTuning.getState().tuning).toEqual({ woven: { pull: 0.8 } });
    expect(Object.keys(useTuning.getState().log)).toEqual(['woven']);
  });

  it('finds a code inside other text', () => {
    tunePaste(`Here you go: ${code({ woven: { v: { pull: 0.35 }, log: [] } })} thanks`);
    expect(useTuning.getState().tuning.woven).toEqual({ pull: 0.35 });
  });

  it('refuses an old code with its own sentence', () => {
    expect(tunePaste('EMT1:abc')).toEqual([strings.tune.result.oldCode]);
  });

  it('refuses bad or cut-off codes and changes nothing', () => {
    tuneSet('woven', { pull: 0.35 }, 'x');
    const good = code({ knit: { v: { pull: 0.1 }, log: [] } });
    for (const bad of ['EMT2:%%%', good.slice(0, 12), 'nothing here']) {
      expect(tunePaste(bad)).toEqual([strings.tune.result.badCode]);
    }
    expect(useTuning.getState().tuning).toEqual({ woven: { pull: 0.35 } });
  });

  it('undoes a paste as one step', () => {
    tuneSet('woven', { pull: 0.35 }, 'x');
    tuneSet('knit', { pull: 0.1 }, 'x');
    const before = useTuning.getState().tuning;
    tunePaste(code({ towel: { v: { pull: 0.5 }, log: [] } }));
    expect(useTuning.getState().tuning).toEqual({ towel: { pull: 0.5 } });
    tuneUndo();
    expect(useTuning.getState().tuning).toEqual(before);
  });
});

describe('localStamp', () => {
  const tz = process.env.TZ;
  afterEach(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });

  it('reads the clock in the local time zone, not UTC', () => {
    process.env.TZ = 'America/New_York';
    expect(localStamp(new Date(Date.UTC(2026, 0, 5, 12, 3)))).toBe('2026-01-05 07:03');
    process.env.TZ = 'Asia/Tokyo';
    expect(localStamp(new Date(Date.UTC(2026, 11, 31, 20, 59)))).toBe('2027-01-01 05:59');
  });

  it('is local time as YYYY-MM-DD HH:MM, zero padded (not UTC)', () => {
    // The Date constructor with parts is local time, so the stamp must read back the same parts.
    expect(localStamp(new Date(2026, 0, 5, 7, 3))).toBe('2026-01-05 07:03');
    expect(localStamp(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31 23:59');
  });
});
