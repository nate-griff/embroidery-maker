import { vi } from 'vitest';
import type { RGB, ShapeObject, TextObject } from '../../src/doc/model';
import { useEditor } from '../../src/state/store';

// Panels measure text through canvasMeasurer; happy-dom has no canvas.
vi.mock('../../src/canvas/textLayout', async (orig) => ({
  ...(await orig<typeof import('../../src/canvas/textLayout')>()),
  canvasMeasurer: () => ({ width: (t: string) => t.length * 5 }),
}));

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
