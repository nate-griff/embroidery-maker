// loadLegacyFont also loads the triangulation libraries (final review M3), so a caller cannot forget
// loadOutlineLibs(). This file never calls loadOutlineLibs itself; vitest gives each test file its
// own module registry, so nothing has loaded the libraries before loadLegacyFont does.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FABRICS } from '../../src/design/fabrics';
import { loadLegacyFont } from '../../src/legacyfonts/glyphSource';
import { renderLegacyText } from '../../src/legacyfonts/render';
import { assertOutlineLibsLoaded } from '../../src/outline/triangulate';
import { useCountingGeom } from '../helpers/countingGeom';

const PUBLIC = fileURLToPath(new URL('../../../../apps/web/public/', import.meta.url));
const ctx = useCountingGeom();

describe('loadLegacyFont', () => {
  it('has the outline libraries loaded when it resolves, so renderLegacyText works without loadOutlineLibs', async () => {
    expect(() => assertOutlineLibsLoaded()).toThrow(/libraries not loaded/);
    const bytes = new Uint8Array(readFileSync(`${PUBLIC}fonts/legacy/fredoka.woff2`));
    const font = await loadLegacyFont('fredoka', bytes);
    expect(() => assertOutlineLibsLoaded()).not.toThrow();
    const r = renderLegacyText(
      font,
      'K',
      { sizeMM: 30, fabric: FABRICS.woven, color: { rgb: [0, 0, 0], name: 'k' } },
      ctx.geom(),
    );
    expect(r.elements.length).toBeGreaterThan(0);
    // idempotent: a second font load is fine
    await loadLegacyFont('fredoka', bytes);
  }, 60_000);
});
