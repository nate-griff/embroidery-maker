import { describe, expect, it } from 'vitest';
import type { EngineElement } from '../../src/elements/sequence';
import type { Pt } from '../../src/geometry/point';
import { order, type Item } from '../../src/outline/order';

const fill = (rings: Pt[][]): EngineElement =>
  ({ kind: 'fill', rings }) as unknown as EngineElement;
const run = (pl: Pt[]): EngineElement =>
  ({ kind: 'stroke', polylines: [pl] }) as unknown as EngineElement;

describe('order (#58)', () => {
  it("after a fill, picks the next element by the fill's whole shell, not its first vertex", () => {
    // a 10 x 2 mm bar whose first vertex is at the left; one run starts near its right end,
    // another 3 mm from its first vertex but 3 mm off the bar
    const bar = fill([
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 2 },
        { x: 0, y: 2 },
      ],
    ]);
    const nearRight = run([
      { x: 10.5, y: 1 },
      { x: 14, y: 1 },
    ]);
    const nearFirst = run([
      { x: -3, y: -0.5 },
      { x: -6, y: -0.5 },
    ]);
    const items: Item[] = [
      { el: bar, group: 0 },
      { el: nearFirst, group: 3 },
      { el: nearRight, group: 3 },
    ];
    const out = order(items);
    expect(out[0]).toBe(bar);
    // 0.5 mm from the shell beats 3.04 mm from its first vertex
    expect(out[1]).toBe(nearRight);
  });

  it('still measures from a point after a run', () => {
    const a = run([
      { x: 0, y: 0 },
      { x: 5, y: 0 },
    ]);
    const near = run([
      { x: 6, y: 0 },
      { x: 9, y: 0 },
    ]);
    const far = run([
      { x: -1, y: 0 },
      { x: -4, y: 0 },
    ]);
    const out = order([
      { el: a, group: 3 },
      { el: far, group: 3 },
      { el: near, group: 3 },
    ]);
    expect(out).toEqual([a, near, far]);
  });
});
