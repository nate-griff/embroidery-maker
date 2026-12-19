import { vi } from 'vitest';
import type { RGB, ShapeObject, TextObject } from '../../src/doc/model';
import { useEditor } from '../../src/state/store';

// Panels measure text through canvasMeasurer or the shared one; happy-dom has no canvas.
vi.mock('../../src/canvas/textLayout', async (orig) => {
  const shared = { width: (t: string) => t.length * 5 };
  return {
    ...(await orig<typeof import('../../src/canvas/textLayout')>()),
    canvasMeasurer: () => {
      // counted on globalThis: this factory runs before the module's own code
      const g = globalThis as { __measurersMade?: number };
      g.__measurersMade = (g.__measurersMade ?? 0) + 1;
      return { width: (t: string) => t.length * 5 };
    },
    sharedMeasurer: () => shared,
  };
});

/** How many fresh canvas measurers the code under test has made; pass 0 to reset. */
export function measurersMade(reset?: 0): number {
  const g = globalThis as { __measurersMade?: number };
  if (reset === 0) g.__measurersMade = 0;
  return g.__measurersMade ?? 0;
}

export const RED: RGB = [200, 30, 40];

export const textObj = (over: Partial<TextObject> = {}): Omit<TextObject, 'id'> => ({
  type: 'text',
  x: 0,
  y: 0,
  rot: 0,
  flip: false,
  text: 'Hi',
  font: 'fredoka',
  size: 20,
  color: [...RED],
  arch: 0,
  filled: true,
  outline: false,
  outlineColor: [20, 20, 20],
  outlineW: 1.5,
  shadow: false,
  shadowColor: [20, 20, 20],
  ...over,
});

export const shapeObj = (over: Partial<ShapeObject> = {}): Omit<ShapeObject, 'id'> => ({
  type: 'shape',
  x: 0,
  y: 0,
  rot: 0,
  flip: false,
  kind: 'heart',
  w: 40,
  h: 36,
  color: [...RED],
  filled: true,
  outline: false,
  outlineColor: [20, 20, 20],
  outlineW: 2,
  ...over,
});

export const st = () => useEditor.getState();
