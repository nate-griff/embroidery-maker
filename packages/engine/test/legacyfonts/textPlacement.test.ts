// placeText (Task 7): the canvas text placement maths, moved from apps/web/src/canvas/textLayout.ts.
// fixtures/textPlacement.json was written by running the web `textLayout` (before the move) on
// these inputs with the fake measurer below, so the engine function must give the same layouts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  placeText,
  type PlacementInput,
  type PlacementMeasurer,
  type TextLayout,
} from '../../src/legacyfonts/textPlacement';

const fixtures: unknown = JSON.parse(
  readFileSync(new URL('./fixtures/textPlacement.json', import.meta.url), 'utf8'),
);

interface Case {
  name: string;
  bounds: boolean;
  input: PlacementInput;
  expected: TextLayout;
}

const W = (t: string): number => t.length * 50;
const plain: PlacementMeasurer = { width: W };
const withBounds: PlacementMeasurer = {
  width: W,
  bounds: (t) => ({ asc: 70, desc: 12, left: W(t) * 0.45, right: W(t) * 0.55 }),
};

describe('placeText', () => {
  const cases = fixtures as Case[];

  it('covers the brief cases, each with and without bounds', () => {
    const names = new Set(cases.map((c) => c.name));
    for (const n of ['straight', 'spacing 20', '2 lines', 'arch 60', 'arch -60', 'arch 190']) {
      expect(names.has(n), n).toBe(true);
    }
    expect(names.has('radius 40, arch 60') && names.has('radius 40, arch -60')).toBe(true);
    expect(cases.filter((c) => c.bounds).length).toBe(cases.length / 2);
  });

  for (const c of cases) {
    it(`${c.name}${c.bounds ? ', with bounds' : ''} equals the web textLayout`, () => {
      const L = placeText(c.input, c.bounds ? withBounds : plain);
      // JSON round trip: the fixture cannot hold -0 or undefined fields.
      expect(JSON.parse(JSON.stringify(L))).toStrictEqual(c.expected);
    });
  }
});
