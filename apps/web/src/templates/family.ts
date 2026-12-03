// Ported from legacy/Embroidery-Maker.html TEMPLATES (family & gifts) (the original MVP, GPL-3.0-or-later)
// the legacy app's layouts in the legacy app's own fonts (R7), so no letter is held to a font range. A field left empty
// adds nothing, and the decoration that only makes sense with words goes with them.
import { strings } from '../strings';
import {
  arcT,
  boxOf,
  fitT,
  isLive,
  mkShape,
  mkText,
  rowH,
  stackLive,
  type DraftObject,
  type Template,
} from './helpers';

const F = strings.tpl.fields;
const D = strings.tpl.defs;
const N = strings.tpl.names;

export const FAMILY: Template[] = [
  {
    id: 'mr-mrs',
    cat: 'family',
    name: N['mr-mrs'],
    fields: [
      { k: 'a', label: F.left, def: D.mr },
      { k: 'b', label: F.right, def: D.mrs },
      { k: 'date', label: F.date, def: D.weddingDate },
    ],
    fonts: ['great-vibes', 'cinzel'],
    build: (v, m, C, meas) => {
      const a = fitT(mkText(v.a || '', 'great-vibes', 20, C.main), m * 0.4, m * 0.26, meas);
      const b = fitT(mkText(v.b || '', 'great-vibes', 20, C.main), m * 0.4, m * 0.26, meas);
      const hh = m * 0.13;
      const hrt = mkShape('heart', hh * 1.1, hh, C.acc);
      // the heart parts two names; beside one name (or none) it would mean nothing
      const row: DraftObject[] = [a, ...(a.text.trim() && b.text.trim() ? [hrt] : []), b].filter(
        isLive,
      );
      const gap = m * 0.04;
      const width = () => row.reduce((s, o) => s + boxOf(o, meas).w, 0) + gap * (row.length - 1);
      rowH(row, gap, meas);
      if (width() > m * 0.95) {
        const words = row.filter((o) => o.type === 'text');
        const rest = width() - words.reduce((s, o) => s + boxOf(o, meas).w, 0);
        const f = (m * 0.95 - rest) / (width() - rest);
        for (const t of words) if (t.type === 'text') t.size *= f;
        rowH(row, gap, meas);
      }
      const top = Math.max(0, ...row.map((o) => boxOf(o, meas).h));
      for (const o of row) o.y = -m * 0.05 - (boxOf(o, meas).cy || 0);
      const d = fitT(
        mkText(v.date || '', 'cinzel', 20, C.main, { spacing: 18 }),
        m * 0.55,
        m * 0.06,
        meas,
      );
      d.y = -m * 0.05 + top / 2 + m * 0.1;
      return [a, hrt, b, d].filter((o) => (o === hrt ? row.includes(hrt) : true));
    },
  },
  {
    id: 'baby',
    cat: 'family',
    name: N.baby,
    fields: [
      { k: 'name', label: F.name, def: D.noah },
      { k: 'info', label: F.smallLine, def: D.babyInfo },
    ],
    fonts: ['pacifico', 'quicksand'],
    build: (v, m, C, meas) => {
      const nm = fitT(mkText(v.name || '', 'pacifico', 20, C.main), m * 0.8, m * 0.26, meas);
      const inf = fitT(mkText(v.info || '', 'quicksand', 20, C.main), m * 0.7, m * 0.06, meas);
      // the moon and its sparkle only go over a name
      if (!nm.text.trim()) return [inf];
      const moon = mkShape('moon', m * 0.22, m * 0.26, C.acc);
      const star = mkShape('sparkle', m * 0.1, m * 0.1, C.acc);
      stackLive([moon, nm, inf], m * 0.06, meas);
      star.x = moon.x + m * 0.16;
      star.y = moon.y - m * 0.06;
      return [moon, star, nm, inf];
    },
  },
  {
    id: 'est',
    cat: 'family',
    name: N.est,
    fields: [
      { k: 'name', label: F.name, def: D.grandma },
      { k: 'est', label: F.smallLine, def: D.est },
    ],
    fonts: ['great-vibes', 'cinzel'],
    build: (v, m, C, meas) => {
      const nm = fitT(mkText(v.name || '', 'great-vibes', 20, C.main), m * 0.9, m * 0.3, meas);
      const e = fitT(
        mkText((v.est || '').toUpperCase(), 'cinzel', 20, C.main, { spacing: 20 }),
        m * 0.42,
        m * 0.065,
        meas,
      );
      stackLive([nm, e], m * 0.06, meas);
      if (!e.text.trim()) return [nm];
      const eb = boxOf(e, meas);
      const lw = Math.max(m * 0.08, (m * 0.8 - eb.w) / 2 - m * 0.04);
      const lines = [-1, 1].map((sx) =>
        mkShape('square', lw, 1.2, C.main, {
          x: (eb.cx ?? 0) + sx * (eb.w / 2 + m * 0.04 + lw / 2),
          y: e.y + (eb.cy ?? 0),
        }),
      );
      return [nm, e, ...lines];
    },
  },
  {
    id: 'pet',
    cat: 'family',
    name: N.pet,
    fields: [{ k: 'name', label: F.petName, def: D.buddy }],
    fonts: ['luckiest'],
    build: (v, m, C, meas) => {
      const ic = mkShape('paw', m * 0.4, m * 0.37, C.main, { y: m * 0.12 });
      const t = arcT(
        mkText((v.name || '').toUpperCase(), 'luckiest', 20, C.main, { spacing: 4 }),
        m * 0.32,
        'top',
        150,
        m * 0.11,
        meas,
      );
      t.x = ic.x;
      t.y = ic.y;
      const bone = mkShape('bone', m * 0.26, m * 0.12, C.acc, { y: ic.y + m * 0.29 });
      return [ic, t, bone];
    },
  },
  {
    id: 'home',
    cat: 'family',
    name: N.home,
    fields: [{ k: 'a', label: F.words, def: D.homeSweetHome }],
    fonts: ['dancing-script'],
    build: (v, m, C, meas) => {
      const hs = mkShape('house', m * 0.42, m * 0.4, C.main);
      const t = fitT(mkText(v.a || '', 'dancing-script', 20, C.main), m * 0.95, m * 0.18, meas);
      stackLive([hs, t], m * 0.05, meas);
      return [hs, t];
    },
  },
];
