// Ported from legacy/Embroidery-Maker.html drawText, knockDraw (the original MVP, GPL-3.0-or-later)
// Words on the board, and what words clear (#89: its own module, so the picture and knockout code
// can draw letters without importing draw.ts, which imports them).
import { fontFamilyOf, SHADOW_DX, SHADOW_DY, type LoadedFont } from '@em/engine';
import type { RGB, TextObject } from '../doc/model';
import { fontCSS, inkFont } from './fonts';
import { objBox } from './geometry';
import { inkTextShape } from './inkText';
import { cachedLayout, type TextMeasurer } from './textLayout';

export const rgbCSS = (c: RGB) => `rgb(${c[0]},${c[1]},${c[2]})`;

/** Running stitches and satin fallbacks are drawn as 0.4 mm lines. */
export const LINE_MM = 0.4;

/** "Sews best" letters, drawn from the engine's own shapes. Each area keeps its own fill rule. */
function drawInkText(c: CanvasRenderingContext2D, o: TextObject, font: LoadedFont, knock?: Knock) {
  const { parts } = inkTextShape(o, font);
  const col = (x: RGB) => (knock ? KNOCK_INK : rgbCSS(x));
  const filled = o.filled !== false;
  const trace = (rings: readonly { x: number; y: number }[][]) => {
    c.beginPath();
    for (const ring of rings) {
      ring.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
      c.closePath();
    }
  };
  const lines = (ls: readonly { x: number; y: number }[][]) => {
    c.beginPath();
    for (const l of ls) l.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
  };
  // the stitched outline is a band of outlineW centred on the letter edge (borderRegion): a stroke
  // of outlineW, drawn before the fill so the inner half is covered, with the band's mitre joins
  // (limit 5, as the engine's; #72). What the words clear keeps round joins.
  c.lineJoin = knock ? 'round' : 'miter';
  c.miterLimit = knock ? 2 : 5;
  const lw = o.outlineW;
  // in knock mode every stroke is grown by `grow` on each side, as the planner grows all the ink (#90)
  const g2 = knock ? 2 * knock.grow : 0;
  const grown = () => {
    if (!knock) return;
    c.strokeStyle = KNOCK_INK;
    c.lineWidth = g2;
    c.stroke();
  };
  const areas = parts.filter((p) => p.kind === 'area');
  // #125: running stitches count as ink in the planner (buffered to LINE_MM wide, round ends), so
  // the outline band and the shadow take them in; a satin that doesn't classify does not.
  const runs = parts.flatMap((p) => (p.kind === 'line' && p.from === 'stroke' ? [p] : []));
  /** Stroke the running stitches `w` mm wide with the buffer's round ends and joins. */
  const runBand = (w: number) => {
    c.save();
    c.lineJoin = 'round';
    c.lineCap = 'round';
    c.lineWidth = w;
    for (const p of runs) {
      lines(p.lines);
      c.stroke();
    }
    c.restore();
  };
  if (o.shadow) {
    c.save();
    c.translate(SHADOW_DX * o.size, SHADOW_DY * o.size);
    c.fillStyle = c.strokeStyle = col(o.shadowColor || [20, 20, 20]);
    for (const p of areas) {
      trace(p.rings);
      if (o.outline) {
        c.lineWidth = lw + g2;
        c.stroke();
      }
      if (filled) {
        c.fill(p.fillRule);
        grown();
      }
    }
    // a run's ink is LINE_MM wide and its band reaches lw / 2 past each side of it
    if (filled || o.outline) runBand(LINE_MM + (o.outline ? lw : 0) + g2);
    c.restore();
  }
  if (o.outline) {
    c.strokeStyle = col(o.outlineColor);
    c.lineWidth = lw + g2;
    for (const p of areas) {
      trace(p.rings);
      c.stroke();
    }
    runBand(LINE_MM + lw + g2);
  }
  c.lineJoin = 'round';
  c.miterLimit = 2;
  // #72: Stitches: Outline sews a running line round the letters (the planner's `run` round their
  // ink), not the letters themselves, so draw just that line. What the words clear is unchanged.
  if (filled && o.stitch === 'outline' && !knock) {
    c.strokeStyle = col(o.color);
    c.lineWidth = LINE_MM;
    for (const p of parts) {
      if (p.kind === 'area') trace(p.rings);
      else lines(p.lines);
      c.stroke();
    }
  } else if (filled) {
    for (const p of parts) {
      if (p.kind === 'area') {
        c.fillStyle = col(p.rgb);
        trace(p.rings);
        c.fill(p.fillRule);
        grown();
      } else {
        c.strokeStyle = col(p.rgb);
        c.lineWidth = LINE_MM + g2;
        lines(p.lines);
        c.stroke();
      }
    }
  }
}

/** Draw the words solid black, grown by `grow` mm: the shape that clears the picture behind them. */
interface Knock {
  grow: number;
}
const KNOCK_INK = '#000';

export function drawText(
  c: CanvasRenderingContext2D,
  o: TextObject,
  m: TextMeasurer,
  knock?: Knock,
) {
  const ink = fontFamilyOf(o.font) === 'inkstitch' ? inkFont(o.font) : undefined;
  if (ink !== undefined) {
    drawInkText(c, o, ink, knock);
    return;
  }
  const L = cachedLayout(o, m);
  const k = o.size / 100;
  c.save();
  c.translate(L.dx, L.dy);
  c.scale(k, k);
  c.font = fontCSS(o.font);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.miterLimit = 2;
  const items = L.straight ? [{ ch: o.text || '', x: 0, y: 0, a: 0, oy: 0 }] : L.chars;
  const paint = (fn: (ch: string) => void) => {
    for (const it of items) {
      c.save();
      c.translate(it.x, it.y);
      c.rotate(it.a);
      c.translate(0, it.oy || 0);
      fn(it.ch);
      c.restore();
    }
  };
  const filled = o.filled !== false;
  // #125: Stitches: Outline sews a running line round the letters (the planner's `run` round their
  // ink), not the letters themselves, so the letters are drawn as that line. What words clear is
  // unchanged.
  const lineLetters = filled && (o.stitch ?? 'auto') === 'outline' && !knock;
  // Outline is drawn twice as wide under filled letters (half is covered), or centered on hollow
  // letters (and on line letters, as the planner's band is centred on the letter edge).
  const lw = ((filled && !lineLetters ? 2 : 1) * o.outlineW) / k;
  // in knock mode every stroke is grown by `grow` on each side, as the planner grows all the ink (#90)
  const g2 = knock ? (2 * knock.grow) / k : 0;
  const grown = () => {
    if (!knock) return;
    // a touch thicker, so thin script strokes clear too (legacy `grow`)
    c.strokeStyle = KNOCK_INK;
    c.lineWidth = g2;
    paint((ch) => c.strokeText(ch, 0, 0));
  };
  if (o.shadow) {
    c.save();
    // the engine's shadow offset (legacy's 8 font units down, 5.6 across), in font units
    c.translate((SHADOW_DX * o.size) / k, (SHADOW_DY * o.size) / k);
    c.fillStyle = c.strokeStyle = knock ? KNOCK_INK : rgbCSS(o.shadowColor || [20, 20, 20]);
    if (o.outline) {
      c.lineWidth = lw + g2;
      paint((ch) => c.strokeText(ch, 0, 0));
    }
    if (filled) {
      paint((ch) => c.fillText(ch, 0, 0));
      grown();
    }
    c.restore();
  }
  if (o.outline) {
    c.strokeStyle = knock ? KNOCK_INK : rgbCSS(o.outlineColor);
    c.lineWidth = lw + g2;
    paint((ch) => c.strokeText(ch, 0, 0));
  }
  if (lineLetters) {
    c.strokeStyle = rgbCSS(o.color);
    c.lineWidth = LINE_MM / k;
    paint((ch) => c.strokeText(ch, 0, 0));
  } else if (filled) {
    c.fillStyle = knock ? KNOCK_INK : rgbCSS(o.color);
    paint((ch) => c.fillText(ch, 0, 0));
    grown();
  }
  c.restore();
}

/**
 * What a word clears, drawn in hoop mm space (legacy knockDraw): `letters` the words solid black and
 * grown 0.7 mm, `box` the words' box padded by max(0.8, 0.12 × its height). Leaves the transform
 * and the style as it found them.
 */
export function drawKnocker(c: CanvasRenderingContext2D, t: TextObject, m: TextMeasurer) {
  c.save();
  c.translate(t.x, t.y);
  c.rotate((t.rot * Math.PI) / 180);
  if (t.flip) c.scale(-1, 1);
  c.fillStyle = c.strokeStyle = KNOCK_INK;
  if (t.clearUnder === 'letters') drawText(c, t, m, { grow: 0.7 });
  else {
    const b = objBox(t, m);
    const pad = Math.max(0.8, b.h * 0.12);
    c.fillRect(
      (b.cx || 0) - b.w / 2 - pad,
      (b.cy || 0) - b.h / 2 - pad,
      b.w + 2 * pad,
      b.h + 2 * pad,
    );
  }
  c.restore();
}
