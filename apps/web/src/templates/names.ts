// Ported from legacy/Embroidery-Maker.html TEMPLATES (the names) (the original MVP, GPL-3.0-or-later)
// the legacy app's layouts, with its screen fonts swapped for the closest "Sews best" ones (see
// docs/ui-changes-from-legacy.md). Every text is held to its font's max size after it is fitted.
import type { TextMeasurer } from '../canvas/textLayout';
import { strings } from '../strings';
import {
  arcT,
  BLOCK_STEPS,
  boxOf,
  clampToFont,
  covering,
  fitIcon,
  fitInChain,
  fitT,
  ICON_OPTIONS,
  inner,
  mkShape,
  mkText,
  placeIn,
  ROUNDED_STEPS,
  rowH,
  SCRIPT_STEPS,
  SERIF_STEPS,
  stackV,
  withSiblings,
  type DraftText,
  type FontChain,
  type Template,
  type TplField,
} from './helpers';

/** R7's font for each of the legacy app's (see docs/ui-changes-from-legacy.md). */
export const NAME_FONTS = {
  fredoka: 'caffeine_KOR',
  pacifico: 'pacificlo',
  luckiest: 'caffeine_KOR',
  cinzel: 'roman_ags',
  dmSerif: 'violin_serif',
  lobster: 'mam_script',
  graduate: 'tt_masters',
  bungee: 'barstitch_bold',
} as const;

/** #109: the stacked last name's and the framed name's fonts, then the serifs they step down to. */
const LAST_NAME_CHAIN: FontChain = [NAME_FONTS.cinzel, ...SERIF_STEPS];
const FRAME_CHAIN: FontChain = [NAME_FONTS.dmSerif, ...SERIF_STEPS];
/** #125: the name arched over a picture, then the rounded sans it steps down to. */
const ARCH_CHAIN: FontChain = [NAME_FONTS.luckiest, ...ROUNDED_STEPS];
/** #125: the sparkled name's script, then the bold scripts it steps down to on the Small hoop. */
const STARS_CHAIN: FontChain = [NAME_FONTS.lobster, ...SCRIPT_STEPS];
/** #125: the varsity name's capitals, then the smaller block capitals it steps down to. */
const VARSITY_CHAIN: FontChain = [NAME_FONTS.graduate, ...BLOCK_STEPS];

const F = strings.tpl.fields;
const D = strings.tpl.defs;
const N = strings.tpl.names;

const nameField = (def: string): TplField => ({ k: 'name', label: F.name, def });

const fit = (o: DraftText, maxW: number, maxH: number, m: TextMeasurer) =>
  clampToFont(fitT(o, maxW, maxH, m));
const place = (
  o: DraftText,
  a: ReturnType<typeof inner>,
  m: TextMeasurer,
  fw: number,
  fh: number,
) => clampToFont(placeIn(o, a, m, fw, fh));

export const NAMES: Template[] = [
  {
    id: 'name-ribbon',
    cat: 'names',
    name: N['name-ribbon'],
    fields: [nameField(D.emma)],
    fonts: withSiblings([NAME_FONTS.fredoka]),
    build: (v, m, C, meas) => {
      const r = mkShape('ribbon', m, m * 0.36, C.main);
      const t = mkText(v.name || '', NAME_FONTS.fredoka, 20, C.con);
      return [r, place(t, inner(r, 14, 32, 86, 62), meas, 0.82, 0.62)];
    },
  },
  {
    id: 'name-hearts',
    cat: 'names',
    name: N['name-hearts'],
    fields: [nameField(D.grandma)],
    fonts: withSiblings([NAME_FONTS.pacifico]),
    build: (v, m, C, meas) => {
      if (!v.name?.trim()) return []; // nothing to put hearts beside
      // #109: a little more room for the word and a little less for the hearts than legacy (0.66,
      // 0.55 and 0.22), so "Grandma" on the Medium hoop reaches Pacificlo's smallest size
      const t = fit(
        mkText(v.name || '', NAME_FONTS.pacifico, 20, C.main),
        m * 0.71,
        m * 0.26,
        meas,
      );
      const th = boxOf(t, meas).h;
      const hs = [0, 1].map(() => mkShape('heart', th * 0.5, th * 0.455, C.main));
      rowH([hs[0]!, t, hs[1]!], th * 0.18, meas);
      return [t, ...hs];
    },
  },
  {
    id: 'name-arch',
    cat: 'names',
    name: N['name-arch'],
    fields: [
      nameField(D.lucy),
      { k: 'icon', label: F.picture, def: 'paw', type: 'select', options: ICON_OPTIONS },
    ],
    fonts: withSiblings([...ARCH_CHAIN]),
    build: (v, m, C, meas) => {
      const s = m * 0.42;
      const ic = fitIcon(mkShape(v.icon || 'paw', s, s, C.main, { y: m * 0.14 }), s);
      // #125: a name that would sew below Caffeine KOR's smallest size steps down the chain
      // (a little longer and taller when that keeps it in range: Caffeine tiny on the Small hoop)
      const t = fitInChain(
        ARCH_CHAIN,
        (font, n) => {
          const w = mkText(v.name || '', font, 20, C.main);
          let size = m * 0.17;
          // Held to the font's range on each pass, so the arc is sized for the letters it ends up
          // with, not for bigger ones the font can't sew (#75).
          for (let k = 0; k < 2; k++) {
            const R = Math.max(ic.w, ic.h) / 2 + m * 0.05 + size * 0.36;
            arcT(w, R, 'top', 150 + 8 * n, m * 0.12 * (1 + 0.04 * n), meas);
            clampToFont(w);
            size = w.size;
          }
          return w;
        },
        1,
      );
      t.x = ic.x;
      t.y = ic.y;
      return [ic, t];
    },
  },
  {
    id: 'name-stacked',
    cat: 'names',
    name: N['name-stacked'],
    fields: [
      { k: 'first', label: F.first, def: D.olivia },
      { k: 'last', label: F.last, def: D.bennett, bigHoopsOnly: true },
    ],
    fonts: withSiblings([...SCRIPT_STEPS, ...LAST_NAME_CHAIN]),
    build: (v, m, C, meas) => {
      // #125: a first name that would sew below Pacificlo's smallest size steps down to
      // Pacificlo tiny (the Small hoop)
      const a = fitInChain(SCRIPT_STEPS, (font) =>
        fitT(mkText(v.first || '', font, 20, C.main), m * 0.88, m * 0.32, meas),
      );
      const both = !!v.first?.trim() && !!v.last?.trim();
      // the rule between the names only when there are two names to part
      const line = mkShape(
        'square',
        both ? Math.min(boxOf(a, meas).w * 0.7, m * 0.6) : 1,
        1.3,
        C.main,
      );
      // #109: Roman AGS sews from 20 mm letters, more than the last name ever gets here, so it
      // steps down to a smaller-range serif (as the monograms do, #73); it may be as wide as the
      // first name's space (legacy 0.75), so it reaches the step-down font's smallest size
      const b = fitInChain(LAST_NAME_CHAIN, (font) =>
        fitT(
          mkText((v.last || '').toUpperCase(), font, 20, C.main, { spacing: 24 }),
          m * 0.88,
          m * 0.1,
          meas,
        ),
      );
      const items = both ? [a, line, b] : [a, b].filter((o) => o.text.trim());
      if (items.length) stackV(items, m * 0.045, meas);
      return items;
    },
  },
  {
    id: 'name-frame',
    cat: 'names',
    name: N['name-frame'],
    fields: [nameField(D.henry)],
    fonts: withSiblings([...FRAME_CHAIN]),
    build: (v, m, C, meas) => {
      const f = mkShape('rounded', m, m * 0.56, C.main, {
        filled: false,
        outline: true,
        outlineColor: [...C.main],
        outlineW: 2.4,
      });
      const g = mkShape('rounded', m * 0.9, m * 0.46, C.main, {
        filled: false,
        outline: true,
        outlineColor: [...C.main],
        outlineW: 1,
      });
      // #109: below Violin Serif's smallest size the name steps down to a smaller-range serif
      const t = fitInChain(FRAME_CHAIN, (font) =>
        placeIn(
          mkText(v.name || '', font, 20, C.main),
          { cx: 0, cy: 0, w: m * 0.8, h: m * 0.38 },
          meas,
          1,
          0.75,
        ),
      );
      return [f, g, t];
    },
  },
  {
    id: 'name-stars',
    cat: 'names',
    name: N['name-stars'],
    fields: [nameField(D.ava)],
    fonts: withSiblings([...STARS_CHAIN]),
    build: (v, m, C, meas) => {
      if (!v.name?.trim()) return []; // nothing to put sparkles around
      // #125: below MAM Script's smallest size the name steps down to Pacificlo, then Pacificlo tiny
      // (a little more room when that keeps it in a bigger script: Pacificlo on the Small hoop)
      const t = fitInChain(
        covering(STARS_CHAIN, v.name),
        (font, n) =>
          fitT(
            mkText(v.name || '', font, 20, C.main),
            m * 0.68 * (1 + 0.03 * n),
            m * (0.3 + 0.01 * n),
            meas,
          ),
        2,
      );
      const b = boxOf(t, meas);
      const s1 = mkShape('sparkle', b.h * 0.55, b.h * 0.55, C.acc, {
        x: -b.w / 2 - b.h * 0.25,
        y: -b.h * 0.42,
      });
      const s2 = mkShape('sparkle', b.h * 0.34, b.h * 0.34, C.acc, {
        x: b.w / 2 + b.h * 0.2,
        y: b.h * 0.38,
      });
      const s3 = mkShape('sparkle', b.h * 0.22, b.h * 0.22, C.acc, {
        x: b.w / 2 + b.h * 0.42,
        y: -b.h * 0.2,
      });
      return [t, s1, s2, s3];
    },
  },
  {
    id: 'name-varsity',
    cat: 'names',
    name: N['name-varsity'],
    fields: [nameField(D.jackson), { k: 'num', label: F.number, def: D.num, max: 3 }],
    fonts: withSiblings([...VARSITY_CHAIN]),
    build: (v, m, C, meas) => {
      // #125: a name that would sew below TT Masters' smallest size (the Small hoop) steps down to
      // smaller block capitals; the number stays in TT Masters
      const name = (v.name || '').toUpperCase();
      // (as wide as the design when that keeps it in a bigger font: Emilio on the Small hoop)
      const t = fitInChain(
        covering(VARSITY_CHAIN, name),
        (font, n) =>
          fitT(
            mkText(name, font, 20, C.main, {
              arch: 30,
              outline: true,
              outlineColor: [...C.acc],
              outlineW: 1.2,
            }),
            m * (n ? 1 : 0.95),
            m * 0.3,
            meas,
          ),
        1,
      );
      const n = fit(
        mkText(v.num || '', NAME_FONTS.graduate, 20, C.main, {
          outline: true,
          outlineColor: [...C.acc],
          outlineW: 1.8,
        }),
        m * 0.7,
        m * 0.48,
        meas,
      );
      stackV([t, n], m * 0.05, meas);
      return [t, n];
    },
  },
  {
    id: 'name-shadow',
    cat: 'names',
    name: N['name-shadow'],
    fields: [nameField(D.max)],
    fonts: withSiblings([NAME_FONTS.bungee]),
    build: (v, m, C, meas) => [
      fit(
        mkText((v.name || '').toUpperCase(), NAME_FONTS.bungee, 20, C.main, {
          shadow: true,
          shadowColor: [...C.acc],
        }),
        m * 0.95,
        m * 0.35,
        meas,
      ),
    ],
  },
];
