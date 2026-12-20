// Ported from legacy/Embroidery-Maker.html INCH, TESTERS, buildTester and the test entries of TEMPLATES (the original MVP, GPL-3.0-or-later)
// One test sew-out per fabric, at real sizes (never scaled): satin bars, touching red and green
// blocks, density swatches and 'Abc 123' at real letter heights. The printed setup sheet is
// export/sheets.ts; the note points at it.
import type { FabricId } from '@em/engine';
import type { TextMeasurer } from '../canvas/textLayout';
import type { Density, RGB } from '../doc/model';
import { strings } from '../strings';
import {
  boxOf,
  clampToFont,
  fitT,
  mkShape,
  minSize,
  mkText,
  withSiblings,
  type DraftObject,
  type Template,
} from './helpers';

/** Real letter heights of the sampler rows, in mm (legacy INCH). */
export const INCH = { '⅝': 15.9, '½': 12.7, '⅜': 9.5, '¼': 6.35 } as const;
type Inch = keyof typeof INCH;

export interface TesterSpec {
  id: string;
  fabric: FabricId;
  bars: number[];
  barH: number;
  rings: boolean;
  blocks: [number, number];
  circle: number;
  dens: Density[];
  densSz: [number, number];
  densWithBlocks?: boolean;
  letters: Inch[];
}

export const TESTERS: readonly TesterSpec[] = [
  {
    id: 'sampler',
    fabric: 'woven',
    bars: [1.5, 2.5, 4, 6, 8],
    barH: 22,
    rings: false,
    blocks: [24, 18],
    circle: 0,
    dens: ['light', 'normal', 'dense'],
    densSz: [20, 14],
    letters: ['½', '⅜', '¼'],
  },
  {
    id: 'test-knit',
    fabric: 'knit',
    bars: [1.5, 2.5, 4, 6],
    barH: 20,
    rings: false,
    blocks: [22, 18],
    circle: 26,
    dens: ['light', 'normal'],
    densSz: [22, 14],
    letters: ['½', '⅜', '¼'],
  },
  {
    id: 'test-fleece',
    fabric: 'fleece',
    bars: [2.5, 4, 6],
    barH: 20,
    rings: true,
    blocks: [24, 18],
    circle: 0,
    dens: ['light', 'normal', 'dense'],
    densSz: [20, 14],
    letters: ['½', '⅜', '¼'],
  },
  {
    id: 'test-towel',
    fabric: 'towel',
    bars: [2.5, 4, 5, 6],
    barH: 18,
    rings: true,
    blocks: [20, 16],
    circle: 0,
    dens: ['normal', 'dense'],
    densSz: [18, 16],
    densWithBlocks: true,
    letters: ['⅝', '½', '⅜'],
  },
];

const T_BLUE: RGB = [40, 90, 200];
const T_RED: RGB = [200, 30, 40];
const T_GREEN: RGB = [45, 140, 60];
const T_DARK: RGB = [35, 35, 35];
const T_GOLD: RGB = [215, 160, 30];
const T_PURPLE: RGB = [120, 60, 160];

/** R7: the tester's letters are Caffeine, the app's default; `fontForSize` picks the tiny one for small rows. */
export const TESTER_FONT = 'caffeine_KOR';
/** #109: the font for a row that Caffeine has no digitised size for; it has a small sibling too. */
export const TESTER_GAP_FONT = 'excalibur_KOR';

/** Build one test sew-out, laid out around (0, 0). Nothing is scaled. */
export function buildTester(spec: TesterSpec, meas: TextMeasurer): DraftObject[] {
  const S = (
    kind: string,
    w: number,
    h: number,
    color: RGB,
    extra: Parameters<typeof mkShape>[4],
  ) => mkShape(kind, w, h, color, extra);
  const rows: DraftObject[][] = [];
  // Row 1: satin bars, thin to wide. On fluffy fabrics, a line circle next to a thin satin ring.
  const r1: DraftObject[] = spec.bars.map((wd) =>
    S('square', wd, spec.barH, T_BLUE, { stitch: 'satin' }),
  );
  if (spec.rings) {
    r1.push(S('circle', 16, 16, T_DARK, { stitch: 'outline' }));
    r1.push(S('band', 16, 16, T_PURPLE, { inner: 0.75, stitch: 'satin' }));
  }
  rows.push(r1);
  // Row 2: red and green blocks touching, plus a round fill (knit) or an outline circle (woven).
  const [bw, bh] = spec.blocks;
  const red = S('square', bw, bh, T_RED, { stitch: 'fill' });
  const green = S('square', bw, bh, T_GREEN, { stitch: 'fill' });
  const r2: DraftObject[] = [red, green];
  if (spec.circle) r2.push(S('circle', spec.circle, spec.circle, T_GOLD, { stitch: 'fill' }));
  else if (!spec.rings) r2.push(S('circle', 18, 18, T_DARK, { stitch: 'outline' }));
  // Density swatches: same size and colour, light to dense.
  const dz: DraftObject[] = spec.dens.map((d) =>
    S('square', spec.densSz[0], spec.densSz[1], spec.circle ? T_PURPLE : T_GOLD, {
      stitch: 'fill',
      density: d,
    }),
  );
  if (spec.densWithBlocks) rows.push([...r2, ...dz]);
  else {
    rows.push(r2);
    rows.push(dz);
  }
  // Letters at real sizes, at most 92 mm wide. They are fitted in the main font; when the small
  // sibling swaps in and comes out wider, they are fitted again in it (#75).
  // #109: a row in the gap between Caffeine tiny's largest letters and Caffeine KOR's smallest
  // (the half-inch row) is set in Excalibur instead, which is digitised for that size.
  const row = (font: string, h: number) => {
    const t = clampToFont(fitT(mkText('Abc 123', font, 20, T_DARK), 92, h, meas));
    return boxOf(t, meas).w > 92 ? clampToFont(fitT(t, 92, h, meas)) : t;
  };
  for (const L of spec.letters) {
    const t = row(TESTER_FONT, INCH[L]);
    rows.push([t.size < minSize(t.font) ? row(TESTER_GAP_FONT, INCH[L]) : t]);
  }
  // Left to right in each row (red and green touch), rows top to bottom with even gaps.
  for (const r of rows) {
    const gaps: number[] = r.map((o, i) => (i === 0 ? 0 : o === green ? 0 : 6));
    const ws = r.map((o) => boxOf(o, meas).w);
    const tot = ws.reduce((a, b) => a + b, 0) + gaps.reduce((a, b) => a + b, 0);
    let x = -tot / 2;
    r.forEach((o, i) => {
      x += gaps[i]!;
      o.x = x + ws[i]! / 2 - (boxOf(o, meas).cx || 0);
      x += ws[i]!;
    });
  }
  const hs = rows.map((r) => Math.max(...r.map((o) => boxOf(o, meas).h)));
  const gap = 6;
  let y = -(hs.reduce((a, b) => a + b, 0) + gap * (rows.length - 1)) / 2;
  rows.forEach((r, i) => {
    r.forEach((o) => (o.y = y + hs[i]! / 2 - (boxOf(o, meas).cy || 0)));
    y += hs[i]! + gap;
  });
  return rows.flat();
}

/** The four test sew-outs, in legacy order. */
export const TESTER_TEMPLATES: Template[] = TESTERS.map((spec) => ({
  id: spec.id,
  cat: 'test',
  name: strings.tpl.names[spec.id as keyof typeof strings.tpl.names],
  fixed: true,
  fabric: spec.fabric,
  fields: [],
  fonts: withSiblings([TESTER_FONT, TESTER_GAP_FONT]),
  note: strings.tpl.testNote(strings.tpl.testWhat[spec.id as keyof typeof strings.tpl.testWhat]),
  build: (_v, _m, _C, meas) => buildTester(spec, meas),
}));
