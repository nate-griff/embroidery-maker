import { describe, expect, it, vi } from 'vitest';
import { knockedPixels } from '../../src/canvas/bitmap';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import type { TextObject } from '../../src/doc/model';
import { textObj } from '../panels/helpers';
import { bitmapObj } from './bitmapObj';

// An ink font arrives after the board first draws: stand in for that with a switch.
const loaded = vi.hoisted(() => ({ on: false }));
vi.mock('../../src/canvas/fonts', async (orig) => ({
  ...(await orig<typeof import('../../src/canvas/fonts')>()),
  inkFont: () => (loaded.on ? ({} as never) : undefined),
}));

const measure: TextMeasurer = { width: (t) => t.length * 50 };

describe('knockedPixels when a font loads late', () => {
  it('recomputes once the knocker font has loaded', () => {
    const o = bitmapObj(50, 50, new Array(2500).fill(0), { mmW: 50 });
    const t = { ...textObj({ text: 'Hi', size: 10, clearUnder: 'box' }), id: 2 } as TextObject;
    const deps = { measure, path: (() => ({})) as never };
    const before = knockedPixels(o, [t], deps);
    expect(knockedPixels(o, [t], deps)).toBe(before);
    loaded.on = true;
    expect(knockedPixels(o, [t], deps)).not.toBe(before);
  });
});
