// Small editor documents for the planner tests.
import type { LocalDesignDoc, ShapeObject, TextObject } from '../../src/doc/model';

export const square = (over: Partial<ShapeObject> = {}): ShapeObject => ({
  id: 1,
  type: 'shape',
  kind: 'square',
  x: 0,
  y: 0,
  rot: 0,
  w: 20,
  h: 20,
  color: [200, 30, 40],
  filled: true,
  outline: false,
  outlineColor: [20, 20, 20],
  outlineW: 1.5,
  ...over,
});

export const words = (over: Partial<TextObject> = {}): TextObject => ({
  id: 2,
  type: 'text',
  x: 0,
  y: 25,
  rot: 0,
  text: 'AB',
  font: 'caffeine_KOR',
  size: 20,
  color: [50, 100, 200],
  arch: 0,
  filled: true,
  outline: false,
  outlineColor: [20, 20, 20],
  outlineW: 1.5,
  shadow: false,
  shadowColor: [95, 95, 95],
  ...over,
});

export const docOf = (
  objects: LocalDesignDoc['objects'],
  over: Partial<LocalDesignDoc> = {},
): LocalDesignDoc => ({ name: 'My design', hoop: 'medium', fabric: 'woven', objects, ...over });
