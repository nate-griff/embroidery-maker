// Ported from legacy/Embroidery-Maker.html textLayout, mctx (the original MVP, GPL-3.0-or-later)
// The canvas text placement maths, moved here from apps/web/src/canvas/textLayout.ts (Stage 5b,
// Task 7) so the canvas preview and renderLegacyText place letters with one function (K§2.8).
// Behaviour is unchanged: apps/web's textLayout is now a thin wrapper over placeText.

/**
 * Measures text in font units (100 = letter size). `bounds` is optional: a real canvas gives the
 * ink box of a straight line measured from its centre and middle (textAlign center, textBaseline
 * middle), so selection boxes hug the letters; without it the layout uses legacy's own fallbacks
 * (ascent and descent 45, left and right half the width).
 */
export interface PlacementMeasurer {
  width(text: string): number;
  bounds?(text: string): { asc: number; desc: number; left: number; right: number };
}

/** The fields of a text object that placement reads. size, radius and outlineW are mm. */
export interface PlacementInput {
  text: string;
  size: number;
  arch: number;
  radius?: number;
  /** Extra room between letters, in font units (100 = letter size). */
  spacing?: number;
  outline: boolean;
  outlineW: number;
  shadow: boolean;
}

/** A letter placed on a line or an arc. x, y, oy are in font units (100 = letter size); a is radians. */
export interface Glyph {
  ch: string;
  x: number;
  y: number;
  a: number;
  oy?: number;
}

/**
 * w, h, dx, dy, cx, cy are in mm. `chars` positions are in font units, exactly as legacy: draw
 * with translate(dx, dy), scale(size / 100), then each glyph at its x, y. A straight line has no
 * glyph list; it is drawn as one string at the origin.
 */
export interface TextLayout {
  straight: boolean;
  chars: Glyph[];
  w: number;
  h: number;
  dx: number;
  dy: number;
  cx?: number;
  cy?: number;
}

/** Legacy's arch limit: 190 is a little more than a full circle, as a share of 100 = π. */
export const MAX_ARCH = 190;

/**
 * The angle, in radians, that text arched by `arch` spans (legacy placeText): |arch| / 100 of π,
 * at most MAX_ARCH. The circle's radius is the text's width over it.
 */
export const archSpan = (arch: number): number =>
  (Math.min(Math.abs(arch), MAX_ARCH) / 100) * Math.PI;

export function placeText(o: PlacementInput, m: PlacementMeasurer): TextLayout {
  const mw = (s: string) => m.width(s);
  const k = o.size / 100;
  const pad = (o.outline ? o.outlineW : 0) + (o.shadow ? o.size * 0.08 : 0);
  const sp = o.spacing || 0; // extra room between letters, in font units (100 = letter size)
  const lines = (o.text || ' ').split('\n');
  const box = (pos: Glyph[], x0: number, x1: number, y0: number, y1: number): TextLayout => ({
    straight: false,
    chars: pos,
    w: (x1 - x0) * k + 2 * pad,
    h: (y1 - y0) * k + 2 * pad,
    dx: -((x0 + x1) / 2) * k,
    dy: -((y0 + y1) / 2) * k,
  });
  if (!o.arch && lines.length === 1 && !sp) {
    const line = lines[0] || ' ';
    const w = mw(line);
    const b = m.bounds?.(line) ?? { asc: 45, desc: 45, left: w / 2, right: w / 2 };
    return {
      straight: true,
      chars: [],
      w: (b.left + b.right) * k + 2 * pad + 1,
      h: (b.asc + b.desc) * k + 2 * pad + 1,
      dx: -((b.right - b.left) / 2) * k,
      dy: -((b.desc - b.asc) / 2) * k,
    };
  }
  if (!o.arch) {
    // Several lines and/or letter spacing: place each letter.
    const LH = 118;
    const pos: Glyph[] = [];
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    lines.forEach((line, li) => {
      const chars = [...line];
      const ws = chars.map((ch) => mw(ch));
      const W = ws.reduce((a, b) => a + b, 0) + sp * Math.max(0, chars.length - 1);
      const y = (li - (lines.length - 1) / 2) * LH;
      let acc = -W / 2;
      chars.forEach((ch, i) => {
        const w = ws[i] ?? 0;
        const x = acc + w / 2;
        acc += w + sp;
        pos.push({ ch, x, y, a: 0 });
        x0 = Math.min(x0, x - w / 2 - 3);
        x1 = Math.max(x1, x + w / 2 + 3);
      });
      y0 = Math.min(y0, y - 50);
      y1 = Math.max(y1, y + 50);
    });
    if (x0 > x1) {
      x0 = -20;
      x1 = 20;
    }
    return box(pos, x0, x1, y0, y1);
  }
  const chars = [...lines.join(' ')];
  const ws = chars.map((ch) => mw(ch));
  const W = ws.reduce((a, b) => a + b, 0) + sp * Math.max(0, chars.length - 1) || 1;
  if (o.radius) {
    // Along a circle of a set size (patches, badges). The object's position is the circle's center.
    const R = o.radius / k;
    const up = o.arch >= 0;
    const joined = lines.join(' ');
    const mb = m.bounds?.(joined);
    const oy = -(((mb?.desc ?? 0) - (mb?.asc ?? 70)) / 2); // center letters on the circle
    let acc = 0,
      x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    const pos = chars.map((ch, i): Glyph => {
      const w = ws[i] ?? 0;
      const th = (acc + w / 2 - W / 2) / R;
      acc += w + sp;
      const x = R * Math.sin(th);
      const y = up ? -R * Math.cos(th) : R * Math.cos(th);
      const e = 40;
      x0 = Math.min(x0, x - e);
      x1 = Math.max(x1, x + e);
      y0 = Math.min(y0, y - e);
      y1 = Math.max(y1, y + e);
      return { ch, x, y, a: up ? th : -th, oy };
    });
    return {
      straight: false,
      chars: pos,
      w: (x1 - x0) * k + 2 * pad,
      h: (y1 - y0) * k + 2 * pad,
      dx: 0,
      dy: 0,
      cx: ((x0 + x1) / 2) * k,
      cy: ((y0 + y1) / 2) * k,
    };
  }
  // Arched, up to a full circle.
  const R = W / archSpan(o.arch);
  const up = o.arch > 0;
  let acc = 0,
    x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  const pos = chars.map((ch, i): Glyph => {
    const w = ws[i] ?? 0;
    const th = (acc + w / 2 - W / 2) / R;
    acc += w + sp;
    const x = R * Math.sin(th);
    const y = (up ? 1 : -1) * R * (1 - Math.cos(th));
    const e = 38;
    x0 = Math.min(x0, x - e);
    x1 = Math.max(x1, x + e);
    y0 = Math.min(y0, y - e);
    y1 = Math.max(y1, y + e);
    return { ch, x, y, a: up ? th : -th };
  });
  return box(pos, x0, x1, y0, y1);
}
