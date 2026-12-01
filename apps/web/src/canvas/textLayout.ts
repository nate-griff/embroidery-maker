// Ported from legacy/Embroidery-Maker.html textLayout, mctx (the original MVP, GPL-3.0-or-later)
import type { TextObject } from '../doc/model';
import { fontCSS } from './fonts';

/**
 * Measures text in the legacy 100px font string (`fontCSS(id)`). `bounds` is optional: a real
 * canvas gives the ink box of a straight line (so selection boxes hug the letters); without it
 * the layout uses legacy's own fallbacks (ascent and descent 45, left and right half the width).
 */
export interface TextMeasurer {
  width(text: string, font: string): number;
  bounds?(text: string, font: string): { asc: number; desc: number; left: number; right: number };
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

/** A measurer backed by an offscreen canvas (browser only). */
export function canvasMeasurer(): TextMeasurer {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  const prep = (font: string) => {
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
  };
  return {
    width(text, font) {
      prep(font);
      return ctx.measureText(text).width;
    },
    bounds(text, font) {
      prep(font);
      const m = ctx.measureText(text);
      return {
        asc: m.actualBoundingBoxAscent ?? 45,
        desc: m.actualBoundingBoxDescent ?? 45,
        left: m.actualBoundingBoxLeft ?? m.width / 2,
        right: m.actualBoundingBoxRight ?? m.width / 2,
      };
    },
  };
}

// Legacy caches the layout on the object (`_tl`, `_tlk`); here it lives beside it, keyed by identity.
let fontEpoch = 0;

/** Call when a font finishes loading: layouts measured before it are measured again. */
export function bumpFontEpoch(): void {
  fontEpoch++;
}

const layoutCache = new WeakMap<TextObject, { key: string; m: TextMeasurer; L: TextLayout }>();

/** `textLayout`, remembered per object until a field that affects layout, the measurer or the font epoch changes. */
export function cachedLayout(o: TextObject, m: TextMeasurer): TextLayout {
  const key = [
    o.text,
    o.font,
    o.size,
    o.arch,
    o.radius || 0,
    o.spacing || 0,
    o.outline ? o.outlineW : 0,
    o.shadow ? 1 : 0,
    fontEpoch,
  ].join('|');
  const hit = layoutCache.get(o);
  if (hit && hit.key === key && hit.m === m) return hit.L;
  const L = textLayout(o, m);
  layoutCache.set(o, { key, m, L });
  return L;
}

export function textLayout(o: TextObject, m: TextMeasurer): TextLayout {
  const font = fontCSS(o.font);
  const mw = (s: string) => m.width(s, font);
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
    const b = m.bounds?.(line, font) ?? { asc: 45, desc: 45, left: w / 2, right: w / 2 };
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
    const mb = m.bounds?.(joined, font);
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
  const span = (Math.min(Math.abs(o.arch), 190) / 100) * Math.PI;
  const R = W / span;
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
