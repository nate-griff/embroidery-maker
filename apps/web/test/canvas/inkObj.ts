import type { TextObject } from '../../src/doc/model';

export const inkObj = (over: Partial<TextObject> = {}): TextObject => ({
  id: 1,
  type: 'text',
  x: 0,
  y: 0,
  rot: 0,
  text: 'AB',
  font: 'caffeine_KOR',
  size: 20,
  color: [10, 20, 30],
  arch: 0,
  filled: true,
  outline: false,
  outlineColor: [200, 0, 0],
  outlineW: 1.5,
  shadow: false,
  shadowColor: [0, 0, 0],
  ...over,
});
