// Ported from legacy/Embroidery-Maker.html buildTemplate (the original MVP, GPL-3.0-or-later)
import { unionBox } from '../canvas/geometry';
import type { TextMeasurer } from '../canvas/textLayout';
import type { DesignObject, Hoop, RGB } from '../doc/model';
import { tplColors, type DraftObject, type Template, type TplCat } from './helpers';
import { MONOGRAMS } from './monograms';

/** Every template there is so far (Stage 8a: the Monograms). */
export const TEMPLATES: readonly Template[] = [...MONOGRAMS];

export const templatesIn = (cat: TplCat): Template[] => TEMPLATES.filter((t) => t.cat === cat);

/**
 * Build a template, then make sure it fits the hoop and sits centred: the layout is made for
 * `m = min(w, h) x 0.9`, then shrunk (never grown) to 94% of the hoop. Words left empty make no
 * object (legacy added an invisible, empty text).
 */
export function buildTemplate(
  T: Template,
  vals: Record<string, string>,
  hoop: Hoop,
  main: RGB,
  meas: TextMeasurer,
): DraftObject[] {
  const m = Math.min(hoop.w, hoop.h) * 0.9;
  const v: Record<string, string> = {};
  for (const f of T.fields) v[f.k] = vals[f.k] ?? f.def;
  const objs = T.build(v, m, tplColors(main), meas).filter(
    (o) => o.type !== 'text' || o.text.trim() !== '',
  );
  if (!objs.length) return objs;
  const G = unionBox(objs as DesignObject[], meas);
  const bw = G[2] - G[0];
  const bh = G[3] - G[1];
  const f = Math.min(1, (hoop.w * 0.94) / bw, (hoop.h * 0.94) / bh);
  const cx = (G[0] + G[2]) / 2;
  const cy = (G[1] + G[3]) / 2;
  for (const o of objs) {
    o.x = (o.x - cx) * f;
    o.y = (o.y - cy) * f;
    if (f < 1) {
      if (o.type === 'text') {
        o.size *= f;
        if (o.radius) o.radius *= f;
        if (o.outline) o.outlineW = Math.max(0.6, o.outlineW * f);
      } else {
        o.w *= f;
        o.h *= f;
        if (o.outline) o.outlineW = Math.max(0.8, o.outlineW * f);
      }
    }
  }
  return objs;
}
