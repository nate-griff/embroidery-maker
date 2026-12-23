// Ported from legacy/Embroidery-Maker.html buildTemplate (the original MVP, GPL-3.0-or-later)
import { unionBox } from '../canvas/geometry';
import type { TextMeasurer } from '../canvas/textLayout';
import type { DesignObject, Hoop, RGB } from '../doc/model';
import {
  isSmallHoop,
  minSize,
  tplColors,
  type DraftObject,
  type Template,
  type TplCat,
} from './helpers';
import { BADGES } from './badges';
import { FAMILY } from './family';
import { HOLIDAYS } from './holidays';
import { MONOGRAMS } from './monograms';
import { NAMES } from './names';
import { TESTER_TEMPLATES } from './testers';
import { WORK } from './work';

/** Every template, in legacy (`TPL_CATS`) order. */
export const TEMPLATES: readonly Template[] = [
  ...TESTER_TEMPLATES,
  ...MONOGRAMS,
  ...NAMES,
  ...BADGES,
  ...FAMILY,
  ...HOLIDAYS,
  ...WORK,
];

export const templatesIn = (cat: TplCat): Template[] => TEMPLATES.filter((t) => t.cat === cat);

/** The template with this id, if there is one. */
export const templateById = (id: string | null): Template | undefined =>
  TEMPLATES.find((t) => t.id === id);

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
  for (const f of T.fields) {
    const val = vals[f.k] ?? f.def;
    // #109: a field sews no more letters than its input takes (some phone keyboards get past
    // maxLength); Script initial's Pacificlo capitals, in a row, would read as lowercase
    v[f.k] = f.max === undefined ? val : Array.from(val).slice(0, f.max).join('');
  }
  // #125: on a hoop smaller than Medium a template keeps its main words and leaves out the lines
  // that would sew below their font's range there
  if (isSmallHoop(hoop)) for (const f of T.fields) if (f.bigHoopsOnly) v[f.k] = '';
  const C = tplColors(main);
  const live = (os: DraftObject[]) => os.filter((o) => o.type !== 'text' || o.text.trim() !== '');
  let objs = live(T.build(v, m, C, meas));
  // R12: letters held at their font's largest size leave the frame too roomy, so build once more
  // with the design size scaled by the tallest clamped text's ratio. The other texts shrink with
  // it, but never below their font's smallest size, and one already at or below it not at all. A
  // text held back less than the tallest one shrinks from the size it asked for, so it counts too.
  if (!T.fixed) {
    let k = 1;
    let most = 0;
    for (const o of objs)
      if (o.type === 'text' && o._asked !== undefined && o._asked > most) {
        most = o._asked;
        k = o.size / o._asked;
      }
    if (most > 0)
      for (const o of objs)
        if (o.type === 'text' && minSize(o.font) > 0)
          // (a hair over the minimum, so float error can't leave it just under: #73)
          k = Math.max(k, Math.min(1, (minSize(o.font) * (1 + 1e-6)) / (o._asked ?? o.size)));
    if (most > 0 && k < 0.98) objs = live(T.build(v, m * k, C, meas));
  }
  return fitTemplate(T, objs, hoop, meas);
}

/**
 * Centre a built template and shrink it (never grow it) to 94% of the hoop; a fixed template is
 * only centred. Drops the runtime `_asked` keys.
 */
export function fitTemplate(
  T: Template,
  objs: DraftObject[],
  hoop: Hoop,
  meas: TextMeasurer,
): DraftObject[] {
  for (const o of objs) if (o.type === 'text') delete o._asked;
  if (!objs.length) return objs;
  const G = unionBox(objs as DesignObject[], meas);
  const bw = G[2] - G[0];
  const bh = G[3] - G[1];
  // A fixed template keeps its real sizes (it is only centred).
  const f = T.fixed ? 1 : Math.min(1, (hoop.w * 0.94) / bw, (hoop.h * 0.94) / bh);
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
