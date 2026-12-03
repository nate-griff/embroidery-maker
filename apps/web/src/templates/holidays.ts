// Ported from legacy/Embroidery-Maker.html TEMPLATES (holidays) (the original MVP, GPL-3.0-or-later)
// the legacy app's layouts in the legacy app's own fonts (R7), so no letter is held to a font range. A field left empty
// adds nothing, and the decoration that only makes sense with words goes with them.
import { strings } from '../strings';
import {
  boxOf,
  fitT,
  inner,
  isLive,
  mkShape,
  mkText,
  placeIn,
  stackLive,
  type Template,
} from './helpers';

const F = strings.tpl.fields;
const D = strings.tpl.defs;
const N = strings.tpl.names;

export const HOLIDAYS: Template[] = [
  {
    id: 'xmas',
    cat: 'holiday',
    name: N.xmas,
    fields: [{ k: 'name', label: F.name, def: D.noelle }],
    fonts: ['mountains-of-christmas'],
    build: (v, m, C, meas) => {
      const tree = mkShape('tree', m * 0.42, m * 0.5, [45, 140, 60]);
      const star = mkShape('star', m * 0.1, m * 0.1, [205, 160, 40]);
      const nm = fitT(
        mkText(v.name || '', 'mountains-of-christmas', 20, C.main),
        m * 0.9,
        m * 0.22,
        meas,
      );
      stackLive([tree, nm], m * 0.05, meas);
      star.x = tree.x;
      star.y = tree.y - tree.h / 2 - m * 0.02;
      return [tree, star, nm];
    },
  },
  {
    id: 'merry',
    cat: 'holiday',
    name: N.merry,
    fields: [
      { k: 'a', label: F.firstLine, def: D.merry },
      { k: 'b', label: F.secondLine, def: D.bright },
    ],
    fonts: ['mountains-of-christmas'],
    build: (v, m, C, meas) => {
      const a = fitT(
        mkText(v.a || '', 'mountains-of-christmas', 20, C.main),
        m * 0.7,
        m * 0.24,
        meas,
      );
      const b = fitT(
        mkText(v.b || '', 'mountains-of-christmas', 20, C.main),
        m * 0.7,
        m * 0.2,
        meas,
      );
      if (!isLive(a) && !isLive(b)) return [];
      stackLive([a, b], m * 0.04, meas);
      const w = Math.max(boxOf(a, meas).w, boxOf(b, meas).w);
      const flakes = [-1, 1].map((sx) =>
        mkShape('snowflake', m * 0.16, m * 0.16, [40, 150, 200], { x: sx * (w / 2 + m * 0.12) }),
      );
      return [a, b, ...flakes];
    },
  },
  {
    id: 'boo',
    cat: 'holiday',
    name: N.boo,
    fields: [{ k: 'a', label: F.words, def: D.boo }],
    fonts: ['creepster'],
    build: (v, m, _C, meas) => {
      // the ghost and the words keep their own colours, whatever the main colour is
      const g = mkShape('ghost', m * 0.42, m * 0.48, [250, 250, 250], {
        outline: true,
        outlineColor: [35, 35, 35],
        outlineW: 1.6,
      });
      const t = fitT(mkText(v.a || '', 'creepster', 20, [240, 130, 30]), m * 0.8, m * 0.24, meas);
      stackLive([g, t], m * 0.05, meas);
      return [g, t];
    },
  },
  {
    id: 'egg',
    cat: 'holiday',
    name: N.egg,
    fields: [{ k: 'name', label: F.name, def: D.lily }],
    fonts: ['pacifico'],
    build: (v, m, C, meas) => {
      const e = mkShape('egg', m * 0.66, m * 0.84, C.main);
      return [
        e,
        placeIn(
          mkText(v.name || '', 'pacifico', 20, C.con),
          inner(e, 20, 44, 80, 70),
          meas,
          0.9,
          0.7,
        ),
      ];
    },
  },
  {
    id: 'valentine',
    cat: 'holiday',
    name: N.valentine,
    fields: [{ k: 'a', label: F.words, def: D.beMine }],
    fonts: ['lobster'],
    build: (v, m, C, meas) => {
      const h = mkShape('heart', m, m * 0.9, C.main);
      return [
        h,
        placeIn(
          mkText(v.a || '', 'lobster', 20, C.con),
          { cx: 0, cy: -m * 0.06, w: m * 0.56, h: m * 0.3 },
          meas,
          1,
          0.8,
        ),
      ];
    },
  },
];
