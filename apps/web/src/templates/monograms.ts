// Ported from legacy/Embroidery-Maker.html TEMPLATES (the monograms) (the original MVP, GPL-3.0-or-later)
// the legacy app's layouts, with R5's "Sews best" fonts in place of its screen fonts: cinzel -> roman_ags,
// playfair-display and abril-fatface -> violin_serif, pacifico -> pacificlo. Every text is held to
// its font's max size after it is fitted (`clampToFont`).
import type { TextMeasurer } from '../canvas/textLayout';
import { strings } from '../strings';
import {
  arcT,
  clampToFont,
  fitT,
  inner,
  mkShape,
  mkText,
  monoLetters,
  placeIn,
  stackV,
  withSiblings,
  type DraftText,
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
    fonts: withSiblings([MONO_FONTS.cinzel]),
    build: (v, m, C, meas) =>
      monoLetters(v.L ?? '', MONO_FONTS.cinzel, C.main, m * 0.95, m * 0.5, m * 0.32, meas),
  },
  {
    id: 'mono-circle',
    cat: 'mono',
    name: N['mono-circle'],
    fields: [initials],
    fonts: withSiblings([MONO_FONTS.cinzel]),
    build: (v, m, C, meas) => [
      mkShape('band', m, m, C.main, { inner: 0.88 }),
      ...monoLetters(v.L ?? '', MONO_FONTS.cinzel, C.main, m * 0.62, m * 0.4, m * 0.26, meas),
    ],
  },
  {
    id: 'mono-scallop',
    cat: 'mono',
    name: N['mono-scallop'],
    fields: [initial(D.initialM)],
    fonts: withSiblings([MONO_FONTS.playfair]),
    build: (v, m, C, meas) => {
      const f = mkShape('scallopframe', m, m, C.main);
      const t = mkText((v.L || 'M').toUpperCase(), MONO_FONTS.playfair, 20, C.main);
      return [f, clampToFont(placeIn(t, inner(f, 28, 28, 72, 72), meas, 0.9, 0.86))];
    },
  },
  {
    id: 'mono-diamond',
    cat: 'mono',
    name: N['mono-diamond'],
    fields: [initials],
    fonts: withSiblings([MONO_FONTS.cinzel]),
    build: (v, m, C, meas) => [
      mkShape('diamond', m * 0.95, m * 0.95, C.main),
      ...monoLetters(v.L ?? '', MONO_FONTS.cinzel, C.con, m * 0.5, m * 0.3, m * 0.19, meas),
    ],
  },
  {
    id: 'mono-heart',
    cat: 'mono',
    name: N['mono-heart'],
    fields: [initials],
    fonts: withSiblings([MONO_FONTS.playfair]),
    build: (v, m, C, meas) => {
      const f = mkShape('heartframe', m, m * 0.92, C.main);
      const a = inner(f, 30, 28, 70, 60);
      const ls = monoLetters(
        v.L ?? '',
        MONO_FONTS.playfair,
        C.main,
        a.w * 0.95,
        a.h * 0.9,
        a.h * 0.58,
        meas,
      );
      ls.forEach((t) => (t.y += a.cy));
      return [f, ...ls];
    },
  },
  {
    id: 'mono-est',
    cat: 'mono',
    name: N['mono-est'],
    fields: [
      { k: 'top', label: F.family, def: D.family },
      { k: 'bot', label: F.bottom, def: D.est },
      initial(D.initialM),
    ],
    fonts: withSiblings([MONO_FONTS.cinzel, MONO_FONTS.abril]),
    build: (v, m, C, meas) => {
      const Ro = m / 2;
      const Ri = m * 0.32;
      const t = Ro - Ri;
      const Rc = (Ro + Ri) / 2;
      const band = mkShape('band', m, m, C.main, { inner: Ri / Ro });
      const word = (s: string | undefined) =>
        mkText((s || '').toUpperCase(), MONO_FONTS.cinzel, 20, C.con, { spacing: 6 });
      const top = clampToFont(arcT(word(v.top), Rc, 'top', 140, t * 0.56, meas));
      const bot = clampToFont(arcT(word(v.bot), Rc, 'bottom', 100, t * 0.56, meas));
      const dots = [-1, 1].map((sx) => mkShape('star', t * 0.34, t * 0.34, C.con, { x: sx * Rc }));
      const ini = fit(
        mkText((v.L || 'M').toUpperCase(), MONO_FONTS.abril, 20, C.main),
        Ri * 1.25,
        Ri * 1.2,
        meas,
      );
      return [band, top, bot, ...dots, ini];
    },
  },
  {
    id: 'mono-script',
    cat: 'mono',
    name: N['mono-script'],
    fields: [initial(D.initialE), { k: 'name', label: F.name, def: D.name }],
    fonts: withSiblings([MONO_FONTS.pacifico, MONO_FONTS.cinzel]),
    build: (v, m, C, meas) => {
      const ini = fit(
        mkText((v.L || 'E').toUpperCase(), MONO_FONTS.pacifico, 20, C.main),
        m * 0.7,
        m * 0.55,
        meas,
      );
      const nm = fit(
        mkText((v.name || '').toUpperCase(), MONO_FONTS.cinzel, 20, C.main, { spacing: 22 }),
        m * 0.85,
        m * 0.1,
        meas,
      );
      stackV([ini, nm], m * 0.06, meas);
      return [ini, nm];
    },
  },
];
