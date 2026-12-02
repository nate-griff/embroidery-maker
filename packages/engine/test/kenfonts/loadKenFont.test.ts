// loadKenFont also loads the triangulation libraries (final review M3), so a caller cannot forget
// loadOutlineLibs(). This file never calls loadOutlineLibs itself; vitest gives each test file its
// own module registry, so nothing has loaded the libraries before loadKenFont does.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FABRICS } from '../../src/design/fabrics';
import { loadKenFont } from '../../src/kenfonts/glyphSource';
import { renderKenText } from '../../src/kenfonts/render';
import { assertOutlineLibsLoaded } from '../../src/outline/triangulate';
import { useCountingGeom } from '../helpers/countingGeom';

const PUBLIC = fileURLToPath(new URL('../../../../apps/web/public/', import.meta.url));
const ctx = useCountingGeom();

describe('loadKenFont', () => {
  it('has the outline libraries loaded when it resolves, so renderKenText works without loadOutlineLibs', async () => {
    expect(() => assertOutlineLibsLoaded()).toThrow(/libraries not loaded/);
    const bytes = new Uint8Array(readFileSync(`${PUBLIC}fonts/ken/fredoka.woff2`));
    const font = await loadKenFont('fredoka', bytes);
    expect(() => assertOutlineLibsLoaded()).not.toThrow();
    const r = renderKenText(
      font,
      'K',
      { sizeMM: 30, fabric: FABRICS.woven, color: { rgb: [0, 0, 0], name: 'k' } },
      ctx.geom(),
    );
    expect(r.elements.length).toBeGreaterThan(0);
    // idempotent: a second font load is fine
    await loadKenFont('fredoka', bytes);
  }, 60_000);
});
