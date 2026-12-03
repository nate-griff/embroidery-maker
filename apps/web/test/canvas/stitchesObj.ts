import type { StitchesObject } from '../../src/doc/model';

export const stitchesObj = (over: Partial<StitchesObject> = {}): StitchesObject => ({
  id: 1,
  type: 'stitches',
  x: 0,
  y: 0,
  rot: 0,
  name: 'Rose.dst',
  data: [0, 0, 1, 10, 0, 0, 20, 0, 0, 0, 0, 2, 30, 10, 0, 40, 10, 0, 0, 0, 3, 0, 0, 1, 0, 20, 0],
  colors: [
    [200, 30, 40],
    [20, 80, 200],
  ],
  baseW: 4,
  baseH: 2,
  scale: 1.5,
  ...over,
});

/** The same, without its id, for `addObject`. */
export const newStitchesObj = (over: Partial<StitchesObject> = {}): Omit<StitchesObject, 'id'> => {
  const o: Partial<StitchesObject> = stitchesObj(over);
  delete o.id;
  return o as Omit<StitchesObject, 'id'>;
};
