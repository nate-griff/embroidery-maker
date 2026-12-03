// Ported from legacy/Embroidery-Maker.html TEMPLATES (the names) (the original MVP, GPL-3.0-or-later)
// the legacy app's layouts, with its screen fonts swapped for the closest "Sews best" ones (see
// docs/ui-changes-from-legacy.md). Every text is held to its font's max size after it is fitted.
import type { TextMeasurer } from '../canvas/textLayout';
import { strings } from '../strings';
import {
  arcT,
  boxOf,
  clampToFont,
  fitIcon,
  fitT,
  ICONS,
  inner,
  mkShape,
  mkText,
  placeIn,
  rowH,
  stackV,
  withSiblings,
  type DraftText,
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

const F = strings.tpl.fields;
const D = strings.tpl.defs;
const N = strings.tpl.names;

/** The picture drop-down: every icon, with its plain name. */
export const ICON_OPTIONS: readonly (readonly [string, string])[] = ICONS.map(
  (k) => [k, strings.tpl.icons[k as keyof typeof strings.tpl.icons]] as const,
);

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
      if (!v.name) return []; // nothing to put hearts beside
      const t = fit(
        mkText(v.name || '', NAME_FONTS.pacifico, 20, C.main),
        m * 0.66,
        m * 0.26,
        meas,
      );
      const th = boxOf(t, meas).h;
      const hs = [0, 1].map(() => mkShape('heart', th * 0.55, th * 0.5, C.main));
      rowH([hs[0]!, t, hs[1]!], th * 0.22, meas);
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
    fonts: withSiblings([NAME_FONTS.luckiest]),
    build: (v, m, C, meas) => {
      const s = m * 0.42;
      const ic = fitIcon(mkShape(v.icon || 'paw', s, s, C.main, { y: m * 0.14 }), s);
      const t = mkText(v.name || '', NAME_FONTS.luckiest, 20, C.main);
      let size = m * 0.17;
      for (let k = 0; k < 2; k++) {
        arcT(t, Math.max(ic.w, ic.h) / 2 + m * 0.05 + size * 0.36, 'top', 150, m * 0.12, meas);
        size = t.size;
      }
      clampToFont(t);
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
      { k: 'last', label: F.last, def: D.bennett },
    ],
    fonts: withSiblings([NAME_FONTS.pacifico, NAME_FONTS.cinzel]),
    build: (v, m, C, meas) => {
      const a = fit(
        mkText(v.first || '', NAME_FONTS.pacifico, 20, C.main),
        m * 0.88,
        m * 0.32,
        meas,
      );
      const both = !!v.first && !!v.last;
      // the rule between the names only when there are two names to part
      const line = mkShape(
        'square',
        both ? Math.min(boxOf(a, meas).w * 0.7, m * 0.6) : 1,
        1.3,
        C.main,
      );
      const b = fit(
        mkText((v.last || '').toUpperCase(), NAME_FONTS.cinzel, 20, C.main, { spacing: 24 }),
        m * 0.75,
        m * 0.1,
        meas,
      );
      const items = both ? [a, line, b] : [a, b].filter((o) => o.text);
      if (items.length) stackV(items, m * 0.045, meas);
      return items;
    },
  },
  {
    id: 'name-frame',
    cat: 'names',
    name: N['name-frame'],
    fields: [nameField(D.henry)],
    fonts: withSiblings([NAME_FONTS.dmSerif]),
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
      const t = mkText(v.name || '', NAME_FONTS.dmSerif, 20, C.main);
      return [f, g, place(t, { cx: 0, cy: 0, w: m * 0.8, h: m * 0.38 }, meas, 1, 0.75)];
    },
  },
  {
    id: 'name-stars',
    cat: 'names',
    name: N['name-stars'],
    fields: [nameField(D.ava)],
    fonts: withSiblings([NAME_FONTS.lobster]),
    build: (v, m, C, meas) => {
      if (!v.name) return []; // nothing to put sparkles around
      const t = fit(mkText(v.name || '', NAME_FONTS.lobster, 20, C.main), m * 0.68, m * 0.3, meas);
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
    fonts: withSiblings([NAME_FONTS.graduate]),
    build: (v, m, C, meas) => {
      const t = fit(
        mkText((v.name || '').toUpperCase(), NAME_FONTS.graduate, 20, C.main, {
          arch: 30,
          outline: true,
          outlineColor: [...C.acc],
          outlineW: 1.2,
        }),
        m * 0.95,
        m * 0.3,
        meas,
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
