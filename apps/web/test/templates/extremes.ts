// Shared by the template tests: every template on the extreme hoops with the extreme words.
import { fontFamilyOf, LETTER_HEIGHT_RATIO, legacyFont, type LegacyFont } from '@em/engine';
import { expect } from 'vitest';
import { fontCSS, inkFont } from '../../src/canvas/fonts';
import { loadLegacyFontById } from '../../src/fonts/load';
import { aabb } from '../../src/canvas/geometry';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { hoopById, type DesignObject, type HoopId } from '../../src/doc/model';
import { buildTemplate } from '../../src/templates/build';
import type { DraftObject, Template } from '../../src/templates/helpers';
import { diskFetch } from '../plan/diskFetch';

/** The stub for a font that is not loaded: every character 50 wide at 100 px. */
const stub = (t: string) => t.length * 50;

const legacy = new Map<string, LegacyFont>();

/**
 * #75: a measurer with the legacy fonts' real advance widths (read from their files on disk, as
 * the engine stitches them), so the inside-hoop checks see how wide legacy-font words really are.
 * A font string it has not loaded (an Ink/Stitch font, drawn from its own letters) uses the stub.
 */
const m: TextMeasurer = {
  width(t, font) {
    const f = legacy.get(font);
    if (f === undefined) return stub(t);
    return f.layoutRun(t).reduce((a, g) => a + g.xAdvanceEm, 0) * 100;
  },
};

/** The measurer the checks use (exported for its own test). */
export const extremesMeasurer = m;

/** Load the template's legacy fonts (once each) into the measurer, keyed by their canvas font string. */
export async function loadLegacy(T: Template): Promise<void> {
  for (const id of T.fonts) {
    if (fontFamilyOf(id) !== 'legacy' || legacyFont(id) === undefined) continue;
    const key = fontCSS(id);
    if (!legacy.has(key)) legacy.set(key, await loadLegacyFontById(id, diskFetch));
  }
}

/** Every box inside the hoop, every size finite and above 0, no text over its font's max, no empty text. */
export function checkObjects(T: Template, objs: DraftObject[], id: HoopId, what: string) {
  const hp = hoopById(id);
  const at = `${T.id} on ${id} with ${what}`;
  for (const o of objs) {
    if (o.type === 'text') {
      expect(o.text.trim(), `${at}: empty text`).not.toBe('');
      expect(Number.isFinite(o.size) && o.size > 0, `${at}: size ${o.size}`).toBe(true);
      const meta = inkFont(o.font)?.meta;
      if (meta)
        expect(
          (LETTER_HEIGHT_RATIO * o.size) / meta.sizeMM,
          `${at}: ${o.font} over its max`,
        ).toBeLessThanOrEqual(meta.maxScale + 1e-9);
    } else {
      expect(
        Number.isFinite(o.w) && o.w > 0 && Number.isFinite(o.h) && o.h > 0,
        `${at}: shape`,
      ).toBe(true);
    }
    const [x0, y0, x1, y1] = aabb(o as DesignObject, m);
    for (const n of [x0, y0, x1, y1]) expect(Number.isFinite(n), `${at}: NaN box`).toBe(true);
    expect(x0, at).toBeGreaterThanOrEqual(-hp.w / 2 - 1e-6);
    expect(x1, at).toBeLessThanOrEqual(hp.w / 2 + 1e-6);
    expect(y0, at).toBeGreaterThanOrEqual(-hp.h / 2 - 1e-6);
    expect(y1, at).toBeLessThanOrEqual(hp.h / 2 + 1e-6);
  }
}

export async function checkExtremes(T: Template): Promise<void> {
  await loadLegacy(T);
  const red: [number, number, number] = [200, 30, 40];
  const words: [string, Record<string, string>][] = [
    ['the defaults', {}],
    ['every field empty', Object.fromEntries(T.fields.map((f) => [f.k, '']))],
    [
      'every text field full',
      Object.fromEntries(
        T.fields.filter((f) => f.type !== 'select').map((f) => [f.k, 'W'.repeat(f.max ?? 30)]),
      ),
    ],
  ];
  for (const id of ['small', 'jumbo', '200x300'] as const)
    for (const [what, vals] of words) {
      const objs = buildTemplate(T, vals, hoopById(id), red, m);
      checkObjects(T, objs, id, what);
      // a field left empty adds nothing: no stitched placeholder words
      if (what === 'every field empty')
        expect(
          objs.filter((o) => o.type === 'text').map((o) => (o as { text: string }).text),
          `${T.id} on ${id}: text from empty fields`,
        ).toEqual([]);
    }
}
