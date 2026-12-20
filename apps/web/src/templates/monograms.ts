// Ported from legacy/Embroidery-Maker.html TEMPLATES (the monograms) (the original MVP, GPL-3.0-or-later)
// the legacy app's layouts, with R5's "Sews best" fonts in place of its screen fonts: cinzel -> roman_ags,
// playfair-display and abril-fatface -> violin_serif, pacifico -> pacificlo. Every text is held to
// its font's max size after it is fitted (`clampToFont`). #73: the serif words step down to
// smaller-range serifs (`MONO_CHAINS`) when they would sew below their font's smallest size.
import type { TextMeasurer } from '../canvas/textLayout';
import { strings } from '../strings';
import {
  arcT,
  clampToFont,
  fitInChain,
  fitT,
  inFontRange,
  inner,
  mkShape,
  mkText,
  monoLetters,
  placeIn,
  SERIF_STEPS,
  stackLive,
  withSiblings,
  type DraftText,
  type FontChain,
  type Template,
  type TplField,
} from './helpers';

/** R5's font for each of the legacy app's (see docs/ui-changes-from-legacy.md). */
export const MONO_FONTS = {
  cinzel: 'roman_ags',
  playfair: 'violin_serif',
  abril: 'violin_serif',
  pacifico: 'pacificlo',
} as const;

/**
 * #73: Roman AGS and Violin Serif only sew well at 20 mm letters and up, too big for most of a
 * monogram on the Medium hoop. Their words step down by size to Dejavu Serif (12.8 to 24 mm), then
 * Apex Simple Small AGS (6.7 to 11.8 mm), both plain serifs; big hoops keep the R5 fonts.
 */
export const MONO_CHAINS = {
  cinzel: [MONO_FONTS.cinzel, ...SERIF_STEPS],
  playfair: [MONO_FONTS.playfair, ...SERIF_STEPS],
  abril: [MONO_FONTS.abril, ...SERIF_STEPS],
} as const satisfies Record<string, FontChain>;

const F = strings.tpl.fields;
const D = strings.tpl.defs;
const N = strings.tpl.names;

const initials: TplField = { k: 'L', label: F.initials3, def: D.initials, max: 3 };
const initial = (def: string): TplField => ({ k: 'L', label: F.initial, def, max: 1 });

const fit = (o: DraftText, maxW: number, maxH: number, m: TextMeasurer) =>
  clampToFont(fitT(o, maxW, maxH, m));

export const MONOGRAMS: Template[] = [
  {
    id: 'mono-classic',
    cat: 'mono',
    name: N['mono-classic'],
    fields: [initials],
    fonts: withSiblings([...MONO_CHAINS.cinzel]),
    build: (v, m, C, meas) =>
      monoLetters(v.L ?? '', MONO_CHAINS.cinzel, C.main, m * 0.95, m * 0.5, m * 0.32, meas),
  },
  {
    id: 'mono-circle',
    cat: 'mono',
    name: N['mono-circle'],
    fields: [initials],
    fonts: withSiblings([...MONO_CHAINS.cinzel]),
    build: (v, m, C, meas) => [
      mkShape('band', m, m, C.main, { inner: 0.88 }),
      ...monoLetters(v.L ?? '', MONO_CHAINS.cinzel, C.main, m * 0.62, m * 0.4, m * 0.26, meas),
    ],
  },
  {
    id: 'mono-scallop',
    cat: 'mono',
    name: N['mono-scallop'],
    fields: [initial(D.initialM)],
    fonts: withSiblings([...MONO_CHAINS.playfair]),
    build: (v, m, C, meas) => {
      const f = mkShape('scallopframe', m, m, C.main);
      const a = inner(f, 28, 28, 72, 72);
      const t = fitInChain(MONO_CHAINS.playfair, (font) =>
        placeIn(mkText((v.L ?? '').toUpperCase(), font, 20, C.main), a, meas, 0.9, 0.86),
      );
      return [f, t];
    },
  },
  {
    id: 'mono-diamond',
    cat: 'mono',
    name: N['mono-diamond'],
    fields: [initials],
    fonts: withSiblings([...MONO_CHAINS.cinzel]),
    build: (v, m, C, meas) => [
      mkShape('diamond', m * 0.95, m * 0.95, C.main),
      ...monoLetters(v.L ?? '', MONO_CHAINS.cinzel, C.con, m * 0.5, m * 0.3, m * 0.19, meas),
    ],
  },
  {
    id: 'mono-heart',
    cat: 'mono',
    name: N['mono-heart'],
    fields: [initials],
    fonts: withSiblings([...MONO_CHAINS.playfair]),
    build: (v, m, C, meas) => {
      const f = mkShape('heartframe', m, m * 0.92, C.main);
      const a = inner(f, 30, 28, 70, 60);
      const letters = (w: number) =>
        monoLetters(v.L ?? '', MONO_CHAINS.playfair, C.main, a.w * w, a.h * 0.9, a.h * 0.58, meas);
      const inRange = (ts: DraftText[]) => ts.every((t) => inFontRange(t.font, [t.size]));
      let ls = letters(0.95);
      // #125: when the letters fall just short of their font's smallest size (the side letters in
      // Apex Simple Small AGS on the Small hoop), they may spread a little wider in the heart
      for (const w of [1, 1.04]) {
        if (inRange(ls)) break;
        const more = letters(w);
        if (inRange(more)) ls = more;
      }
      ls.forEach((t) => (t.y += a.cy));
      return [f, ...ls];
    },
  },
  {
    id: 'mono-est',
    cat: 'mono',
    name: N['mono-est'],
    fields: [
      { k: 'top', label: F.family, def: D.family, bigHoopsOnly: true },
      { k: 'bot', label: F.bottom, def: D.est, bigHoopsOnly: true },
      initial(D.initialM),
    ],
    fonts: withSiblings([...MONO_CHAINS.cinzel, ...MONO_CHAINS.abril]),
    build: (v, m, C, meas) => {
      const Ro = m / 2;
      const Ri = m * 0.32;
      const t = Ro - Ri;
      const Rc = (Ro + Ri) / 2;
      const band = mkShape('band', m, m, C.main, { inner: Ri / Ro });
      const word = (s: string | undefined, side: 'top' | 'bottom', deg: number) =>
        fitInChain(MONO_CHAINS.cinzel, (font) =>
          arcT(
            mkText((s || '').toUpperCase(), font, 20, C.con, { spacing: 6 }),
            Rc,
            side,
            deg,
            t * 0.56,
            meas,
          ),
        );
      const top = word(v.top, 'top', 140);
      const bot = word(v.bot, 'bottom', 100);
      const dots = [-1, 1].map((sx) => mkShape('star', t * 0.34, t * 0.34, C.con, { x: sx * Rc }));
      const ini = fitInChain(MONO_CHAINS.abril, (font) =>
        fitT(mkText((v.L ?? '').toUpperCase(), font, 20, C.main), Ri * 1.25, Ri * 1.2, meas),
      );
      return [band, top, bot, ...dots, ini];
    },
  },
  {
    id: 'mono-script',
    cat: 'mono',
    name: N['mono-script'],
    fields: [initial(D.initialE), { k: 'name', label: F.name, def: D.name, bigHoopsOnly: true }],
    fonts: withSiblings([MONO_FONTS.pacifico, ...MONO_CHAINS.cinzel]),
    build: (v, m, C, meas) => {
      const ini = fit(
        mkText((v.L ?? '').toUpperCase(), MONO_FONTS.pacifico, 20, C.main),
        m * 0.7,
        m * 0.55,
        meas,
      );
      const nm = fitInChain(MONO_CHAINS.cinzel, (font) =>
        fitT(
          mkText((v.name ?? '').toUpperCase(), font, 20, C.main, { spacing: 12 }),
          m * 0.9,
          m * 0.1,
          meas,
        ),
      );
      stackLive([ini, nm], m * 0.06, meas);
      return [ini, nm];
    },
  },
];
