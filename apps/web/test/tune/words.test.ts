import { describe, expect, it } from 'vitest';
import { strings } from '../../src/strings';
import { fabricLabel, fabricWord, tuneLine } from '../../src/tune/words';

describe('tune words', () => {
  it('reads each change as a sentence', () => {
    expect(tuneLine({ key: 'pull', from: 0.25, to: 0.35 })).toBe('Edge overlap: 0.25 mm → 0.35 mm');
    expect(tuneLine({ key: 'dens', from: 1, to: 1.3 })).toBe('Stitch coverage: 100% → 77%');
    expect(tuneLine({ key: 'minLetter', from: 5, to: 14 })).toBe(
      'Smallest letters: 5.0 mm (.20 in) → 14.0 mm (.55 in)',
    );
    expect(tuneLine({ key: 'ul', from: 20, to: 22 })).toBe(
      'Support stitches under fills: rows 2.0 mm apart → rows 2.2 mm apart',
    );
    expect(tuneLine({ key: 'satMax', from: 6, to: 7.5 })).toBe('Widest satin: 6.0 mm → 7.5 mm');
    expect(tuneLine({ key: 'edgeRun', from: false, to: true })).toBe(
      'Holding line around shapes: off → on',
    );
  });

  it('names fabrics and marks tuned ones', () => {
    expect(fabricWord('woven')).toBe('Woven');
    expect(fabricLabel('woven', { woven: { pull: 0.35 } })).toMatch(/✓ tuned$/);
    expect(fabricLabel('knit', {})).toBe(strings.fabrics.knit);
  });
});
