// Ported from legacy/Embroidery-Maker.html textLayout, mctx (the original MVP, GPL-3.0-or-later)
import {
  placeText,
  type PlacementGlyph as Glyph,
  type PlacementLayout as TextLayout,
  type PlacementMeasurer,
} from '@em/engine';
import type { TextObject } from '../doc/model';
import { ContentCache } from './contentCache';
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

// The placement maths and its shapes live in the engine (Stage 5b), shared with renderLegacyText.
export type { Glyph, TextLayout };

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

let shared: TextMeasurer | undefined;

/**
 * The one canvas measurer the board and the panels share. The layout cache below is keyed on the
 * measurer, so a fresh one per call (or per store update) would measure every text again (#89).
 */
export function sharedMeasurer(): TextMeasurer {
  return (shared ??= canvasMeasurer());
}

// Legacy caches the layout on the object (`_tl`, `_tlk`); here it lives beside it, keyed by identity.
let epoch = 0;

/** Call when a font finishes loading: layouts measured before it are measured again. */
export function bumpFontEpoch(): void {
  epoch++;
}

/** How many fonts have finished loading: a cache keyed on layout adds it to its key. */
export function fontEpoch(): number {
  return epoch;
}

// Not by identity, though: the store clones every object on each edit and pointermove, so the
// cache is keyed by the fields that affect the layout, per measurer (#26).
const layoutCache = new ContentCache<TextMeasurer, TextLayout>();

/** What `textLayout` reads from a text object, as a cache key. */
export function layoutKey(o: TextObject): string {
  return JSON.stringify([
    o.text,
    o.font,
    o.size,
    o.arch,
    o.radius || 0,
    o.spacing || 0,
    o.outline ? o.outlineW : 0,
    o.shadow ? 1 : 0,
  ]);
}

/** `textLayout`, remembered by the fields that affect layout, the measurer and the font epoch. */
export function cachedLayout(o: TextObject, m: TextMeasurer): TextLayout {
  return layoutCache.get(m, `${epoch}|${layoutKey(o)}`, () => textLayout(o, m));
}

/** The legacy layout of a text object: the engine's placeText, measured in its 100px font string. */
export function textLayout(o: TextObject, m: TextMeasurer): TextLayout {
  const font = fontCSS(o.font);
  const measure: PlacementMeasurer = { width: (s) => m.width(s, font) };
  if (m.bounds !== undefined) {
    const bounds = m.bounds.bind(m);
    measure.bounds = (s) => bounds(s, font);
  }
  return placeText(o, measure);
}
