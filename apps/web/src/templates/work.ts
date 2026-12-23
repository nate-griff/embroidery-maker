// Ported from legacy/Embroidery-Maker.html TEMPLATES (work & school) (the original MVP, GPL-3.0-or-later)
// the legacy app's layouts in the legacy app's own fonts (R7), so no letter is held to a font range. A field left empty
// adds nothing, and the decoration that only makes sense with words goes with them.
import { strings } from '../strings';
import { boxOf, fitT, inner, mkShape, mkText, stackLive, type Template } from './helpers';

const F = strings.tpl.fields;
const D = strings.tpl.defs;
const N = strings.tpl.names;

export const WORK: Template[] = [
  {
    id: 'nurse',
    cat: 'work',
    name: N.nurse,
    fields: [
      { k: 'name', label: F.name, def: D.jessica },
      { k: 'cred', label: F.credentials, def: D.rnBsn },
    ],
    fonts: ['fredoka'],
    build: (v, m, C, meas) => {
      const cr = mkShape('medcross', m * 0.28, m * 0.28, C.main);
      const nm = fitT(mkText(v.name || '', 'fredoka', 20, C.main), m * 0.92, m * 0.2, meas);
      const cd = fitT(
        mkText(v.cred || '', 'fredoka', 20, C.main, { spacing: 6 }),
        m * 0.6,
        m * 0.09,
        meas,
      );
      stackLive([cr, nm, cd], m * 0.05, meas);
      return [cr, nm, cd];
    },
  },
  {
    id: 'teacher',
    cat: 'work',
    name: N.teacher,
    fields: [
      { k: 'name', label: F.name, def: D.msGarcia },
      { k: 'sub', label: F.smallLine, def: D.grade },
    ],
    fonts: ['dancing-script', 'quicksand'],
    build: (v, m, C, meas) => {
      const ap = mkShape('apple', m * 0.36, m * 0.4, [200, 30, 40]);
      const nm = fitT(mkText(v.name || '', 'dancing-script', 20, C.main), m * 0.92, m * 0.2, meas);
      const sb = fitT(
        mkText((v.sub || '').toUpperCase(), 'quicksand', 20, C.main, { spacing: 14 }),
        m * 0.6,
        m * 0.07,
        meas,
      );
      stackLive([ap, nm, sb], m * 0.05, meas);
      return [ap, nm, sb];
    },
  },
  {
    id: 'business',
    cat: 'work',
    name: N.business,
    fields: [
      { k: 'name', label: F.businessName, def: D.stitchCo },
      { k: 'tag', label: F.tagline, def: D.handmade2 },
    ],
    fonts: ['playfair-display', 'quicksand'],
    build: (v, m, C, meas) => {
      const nm = fitT(
        mkText(v.name || '', 'playfair-display', 20, C.main),
        m * 0.92,
        m * 0.22,
        meas,
      );
      const tg = fitT(
        mkText((v.tag || '').toUpperCase(), 'quicksand', 20, C.main, { spacing: 18 }),
        m * 0.8,
        m * 0.06,
        meas,
      );
      // the rule between the two lines only when there are two lines to part
      const both = !!nm.text.trim() && !!tg.text.trim();
      const line = mkShape(
        'square',
        both ? Math.min(boxOf(nm, meas).w * 0.8, m * 0.7) : 1,
        1.2,
        C.main,
      );
      const items = both ? [nm, line, tg] : [nm, tg];
      stackLive(items, m * 0.04, meas);
      return items;
    },
  },
  {
    id: 'team',
    cat: 'work',
    name: N.team,
    fields: [
      { k: 'name', label: F.teamName, def: D.tigers },
      { k: 'sub', label: F.smallLine, def: D.softball },
    ],
    fonts: ['graduate', 'russo-one'],
    build: (v, m, C, meas) => {
      const make = (k: number) => {
        const sh = mkShape('shield', m * 0.78 * k, m * 0.9 * k, C.main);
        const a = inner(sh, 18, 22, 82, 70);
        const nm = fitT(
          mkText((v.name || '').toUpperCase(), 'graduate', 20, C.con, {
            outline: true,
            outlineColor: [...C.acc],
            outlineW: 1,
          }),
          a.w * 0.95,
          a.h * 0.4,
          meas,
        );
        const sb = fitT(
          mkText((v.sub || '').toUpperCase(), 'russo-one', 20, C.con, { spacing: 6 }),
          a.w * 0.8,
          a.h * 0.16,
          meas,
        );
        return { sh, a, nm, sb };
      };
      let d = make(1);
      // #118: words held at fitT's 3 mm floor (a long small line on a small hoop, or very long
      // words) are wider or taller than the shield's inner area; grow the shield until they fit
      // (the whole patch is then shrunk to the hoop, as any template is)
      const box = (t: typeof d.nm) => (t.text.trim() ? boxOf(t, meas) : { w: 0, h: 0 });
      const bn = box(d.nm);
      const bs = box(d.sb);
      const grow = Math.max(bn.w / d.a.w, bs.w / d.a.w, (bn.h + bs.h) / (d.a.h * 0.9));
      if (grow > 1 + 1e-9) d = make(grow * (1 + 1e-6));
      stackLive([d.nm, d.sb], d.a.h * 0.1, meas, d.a.cy);
      return [d.sh, d.nm, d.sb];
    },
  },
];
