// Ported from legacy/Embroidery-Maker.html TEMPLATES (the badges & patches) (the original MVP, GPL-3.0-or-later)
// the legacy app's layouts, with its screen fonts swapped for the closest "Sews best" ones (see
// docs/ui-changes-from-legacy.md). Every text is held to its font's max size after it is fitted.
import type { TextMeasurer } from '../canvas/textLayout';
import type { RGB } from '../doc/model';
import { strings } from '../strings';
import {
  arcT,
  BLOCK_STEPS,
  BOLD_STEPS,
  clampToFont,
  covering,
  fitIcon,
  fitInChain,
  fitT,
  ICON_OPTIONS,
  inner,
  mkShape,
  mkText,
  pickFromChain,
  placeIn,
  SCRIPT_STEPS,
  SERIF_STEPS,
  stackV,
  withSiblings,
  type DraftText,
  type FontChain,
  type Template,
} from './helpers';

/** R7's font for each of the legacy app's (see docs/ui-changes-from-legacy.md). */
export const BADGE_FONTS = {
  anton: 'tt_directors',
  russo: 'excalibur_KOR',
  lobster: 'mam_script',
  cinzelDeco: 'roman_ags',
  dancing: 'magnolia_KOR',
  pacifico: 'pacificlo',
  luckiest: 'manga_impact',
} as const;

/** #109: the seal's middle word's font, then the bold script it steps down to. */
const SEAL_MID_CHAIN: FontChain = [BADGE_FONTS.lobster, ...SCRIPT_STEPS];
/** #125: the patch's and the ticket's capitals, then the smaller block capitals they step down to. */
const BLOCK_CHAIN: FontChain = [BADGE_FONTS.anton, ...BLOCK_STEPS];
/** #125: the shield's initial, then the plain serifs it steps down to. */
const SHIELD_CHAIN: FontChain = [BADGE_FONTS.cinzelDeco, ...SERIF_STEPS];
/** #125: the speech bubble's words, then the bold sans they step down to. */
const SPEECH_CHAIN: FontChain = [BADGE_FONTS.luckiest, ...BOLD_STEPS];
/** #125: the tag's word, then the small sibling it steps down to. */
const TAG_CHAIN: FontChain = [BADGE_FONTS.dancing, 'magnolia_small'];

const F = strings.tpl.fields;
const D = strings.tpl.defs;
const N = strings.tpl.names;

const lum = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const fit = (o: DraftText, maxW: number, maxH: number, m: TextMeasurer) =>
  clampToFont(fitT(o, maxW, maxH, m));
const place = (
  o: DraftText,
  a: ReturnType<typeof inner>,
  m: TextMeasurer,
  fw: number,
  fh: number,
) => clampToFont(placeIn(o, a, m, fw, fh));

export const BADGES: Template[] = [
  {
    id: 'patch-round',
    cat: 'badges',
    name: N['patch-round'],
    fields: [
      { k: 'top', label: F.topWords, def: D.adventure },
      { k: 'bot', label: F.bottom, def: D.club },
      { k: 'icon', label: F.centerPicture, def: 'star', type: 'select', options: ICON_OPTIONS },
    ],
    fonts: withSiblings([...BLOCK_CHAIN]),
    build: (v, m, C, meas) => {
      const Ro = m / 2;
      const Ri = m * 0.3;
      const t = Ro - Ri;
      const Rc = (Ro + Ri) / 2;
      const band = mkShape('band', m, m, C.main, { inner: Ri / Ro });
      const up = [(v.top || '').toUpperCase(), (v.bot || '').toUpperCase()] as const;
      const words = (font: string) => [
        arcT(mkText(up[0], font, 20, C.con, { spacing: 5 }), Rc, 'top', 145, t * 0.6, meas),
        arcT(mkText(up[1], font, 20, C.con, { spacing: 5 }), Rc, 'bottom', 110, t * 0.6, meas),
      ];
      // #125: both words in one font, stepping down to smaller block capitals together when
      // either would sew below TT Directors' smallest size (the Small hoop)
      const font = pickFromChain(covering(BLOCK_CHAIN, ...up), (f) =>
        words(f)
          .filter((w) => w.text.trim())
          .map((w) => w.size),
      );
      const [top, bot] = words(font).map((w) => clampToFont(w)) as [DraftText, DraftText];
      const dots = [-1, 1].map((sx) => mkShape('circle', t * 0.2, t * 0.2, C.con, { x: sx * Rc }));
      const s = Ri * 1.15;
      const ic = fitIcon(mkShape(v.icon || 'star', s, s, C.main), s);
      return [band, top, bot, ...dots, ic];
    },
  },
  {
    id: 'seal',
    cat: 'badges',
    name: N.seal,
    fields: [
      { k: 'top', label: F.aroundTop, def: D.bestTeacher, bigHoopsOnly: true },
      { k: 'mid', label: F.middleWord, def: D.mrsLee },
      { k: 'bot', label: F.alongBottom, def: D.year, bigHoopsOnly: true },
    ],
    fonts: withSiblings([BADGE_FONTS.russo, ...SEAL_MID_CHAIN]),
    build: (v, m, C, meas) => {
      const seal = mkShape('seal', m, m, C.main);
      const disc = mkShape('circle', m * 0.78, m * 0.78, C.con);
      const ring = mkShape('band', m * 0.7, m * 0.7, C.main, { inner: 0.97 });
      const Rc = m * 0.27;
      const word = (s: string | undefined) =>
        mkText((s || '').toUpperCase(), BADGE_FONTS.russo, 20, C.main, { spacing: 4 });
      const top = clampToFont(arcT(word(v.top), Rc, 'top', 150, m * 0.062, meas));
      const bot = clampToFont(arcT(word(v.bot), Rc, 'bottom', 90, m * 0.062, meas));
      // #109: MAM Script sews from 19.6 mm letters, more than the middle word gets on most hoops,
      // so it steps down to Pacificlo, then Pacificlo tiny
      // with no words around the ring (the Small hoop, #125) it may fill more of the disc
      const alone = !v.top?.trim() && !v.bot?.trim();
      const mid = fitInChain(SEAL_MID_CHAIN, (font) =>
        fitT(
          mkText(v.mid || '', font, 20, C.main),
          m * (alone ? 0.56 : 0.38),
          m * (alone ? 0.24 : 0.14),
          meas,
        ),
      );
      // the seal is sized by the hoop, not by this word, so a word held at its font's largest
      // size doesn't shrink the seal (R12)
      delete mid._asked;
      return [seal, disc, ring, top, bot, mid];
    },
  },
  {
    id: 'shield',
    cat: 'badges',
    name: N.shield,
    fields: [
      { k: 'L', label: F.initial, def: D.initialK, max: 2 },
      { k: 'name', label: F.ribbonName, def: D.knights },
    ],
    fonts: withSiblings([...SHIELD_CHAIN, BADGE_FONTS.russo]),
    build: (v, m, C, meas) => {
      const sh = mkShape('shield', m * 0.68, m * 0.8, C.main, { y: -m * 0.08 });
      // #125: an initial that would sew below Roman AGS's smallest size steps down to plain serifs
      const L = (v.L || '').toUpperCase();
      const ini = fitInChain(covering(SHIELD_CHAIN, L), (font) =>
        placeIn(mkText(L, font, 20, C.con), inner(sh, 22, 14, 78, 66), meas, 0.85, 0.8),
      );
      const r = mkShape('ribbon', m, m * 0.3, C.acc, { y: sh.y + sh.h / 2 - m * 0.06 });
      const nm = place(
        mkText(
          (v.name || '').toUpperCase(),
          BADGE_FONTS.russo,
          20,
          lum(C.acc) < 165 ? [250, 250, 250] : [35, 35, 35],
        ),
        inner(r, 14, 32, 86, 62),
        meas,
        0.84,
        0.6,
      );
      return [sh, ini, r, nm];
    },
  },
  {
    id: 'tag',
    cat: 'badges',
    name: N.tag,
    fields: [{ k: 'name', label: F.words, def: D.handmade }],
    smallNote: strings.tpl.bigHoopTemplate,
    fonts: withSiblings([BADGE_FONTS.dancing]),
    build: (v, m, C, meas) => {
      const tg = mkShape('tag', m, m * 0.47, C.main);
      // #125: a little wider (to 67 of the tag's 70, filled to 92%) so "Handmade" reaches
      // Magnolia KOR's smallest size on 200 mm hoops; a word that still falls below it sews in
      // Magnolia small (held to its largest size) rather than below Magnolia KOR's range
      const a = inner(tg, 12, 34, 67, 66);
      return [
        tg,
        fitInChain(TAG_CHAIN, (font) =>
          placeIn(mkText(v.name || '', font, 20, C.con), a, meas, 0.92, 0.72),
        ),
      ];
    },
  },
  {
    id: 'ticket',
    cat: 'badges',
    name: N.ticket,
    fields: [
      { k: 'a', label: F.bigWords, def: D.admitOne },
      { k: 'b', label: F.smallWords, def: D.movieNight, bigHoopsOnly: true },
    ],
    fonts: withSiblings([...BLOCK_CHAIN, BADGE_FONTS.pacifico]),
    build: (v, m, C, meas) => {
      const tk = mkShape('ticket', m, m * 0.52, C.main);
      const a = inner(tk, 20, 30, 80, 70);
      // #125: big words that would sew below TT Directors' smallest size step down to smaller
      // block capitals (the Small hoop)
      const A = (v.a || '').toUpperCase();
      // (with tighter letter spacing when that keeps it in range: Excalibur small on the Small hoop)
      const big = fitInChain(
        covering(BLOCK_CHAIN, A),
        (font, n) =>
          fitT(mkText(A, font, 20, C.con, { spacing: [6, 3, 0][n] }), a.w * 0.95, a.h * 0.42, meas),
        2,
      );
      const small = fit(
        mkText(v.b || '', BADGE_FONTS.pacifico, 20, C.con),
        a.w * 0.8,
        a.h * 0.32,
        meas,
      );
      stackV([big, small], a.h * 0.1, meas, a.cy);
      return [tk, big, small];
    },
  },
  {
    id: 'speech',
    cat: 'badges',
    name: N.speech,
    fields: [{ k: 'a', label: F.words, def: D.hello }],
    fonts: withSiblings([...SPEECH_CHAIN]),
    build: (v, m, C, meas) => {
      const sp = mkShape('speech', m, m * 0.8, C.main);
      // #125: words that would sew below Manga Impact's smallest size step down to a bold sans
      const t = fitInChain(covering(SPEECH_CHAIN, v.a || ''), (font) =>
        placeIn(mkText(v.a || '', font, 20, C.con), inner(sp, 14, 20, 86, 62), meas, 0.92, 0.7),
      );
      return [sp, t];
    },
  },
];
