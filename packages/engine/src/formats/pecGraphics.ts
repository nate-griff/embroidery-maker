// Ported from pyembroidery 1.5.1 PecGraphics.py (MIT)
// The 48x38 one-bit thumbnails Brother machines show for a PEC design: 6 bytes per row, least
// significant bit first.

export const PEC_ICON_STRIDE = 6;
export const PEC_ICON_HEIGHT = 38;

/** Bounds as [left, top, right, bottom]. */
export type Extends = readonly [number, number, number, number];

// PecGraphics.blank: an empty icon with a rounded frame.
const BLANK_ROWS: readonly (readonly number[])[] = [
  [0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  [0xf0, 0xff, 0xff, 0xff, 0xff, 0x0f],
  [0x08, 0x00, 0x00, 0x00, 0x00, 0x10],
  [0x04, 0x00, 0x00, 0x00, 0x00, 0x20],
  ...Array.from({ length: 30 }, () => [0x02, 0x00, 0x00, 0x00, 0x00, 0x40]),
  [0x04, 0x00, 0x00, 0x00, 0x00, 0x20],
  [0x08, 0x00, 0x00, 0x00, 0x00, 0x10],
  [0xf0, 0xff, 0xff, 0xff, 0xff, 0x0f],
  [0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
];

/** PecGraphics.get_blank: a fresh copy of the framed empty icon (228 bytes). */
export function getBlank(): number[] {
  return BLANK_ROWS.flat();
}

/**
 * PecGraphics.graphic_mark_bit, including Python's list semantics: a negative index counts from
 * the end, and an index outside the list is skipped (draw_scaled catches the IndexError).
 */
function markBit(graphic: number[], x: number, y: number, stride: number): void {
  let i = y * stride + Math.trunc(x / 8);
  if (i < 0) i += graphic.length;
  if (i < 0 || i >= graphic.length) return;
  graphic[i]! |= 1 << (((x % 8) + 8) % 8);
}

/**
 * PecGraphics.draw_scaled: scales `points` so `ext` fits the icon minus `buffer` pixels, centers
 * them and sets one bit per point. The float operations follow the Python order exactly so the
 * floored pixel positions match pyembroidery.
 */
export function drawScaled(
  ext: Extends,
  points: readonly { x: number; y: number }[],
  graphic: number[],
  stride: number,
  buffer = 5,
): void {
  const [left, top, right, bottom] = ext;
  let diagramWidth = right - left;
  let diagramHeight = bottom - top;
  const graphicWidth = stride * 8;
  const graphicHeight = graphic.length / stride;
  if (diagramWidth === 0) diagramWidth = 1;
  if (diagramHeight === 0) diagramHeight = 1;
  const scale = Math.min(
    (graphicWidth - buffer) / diagramWidth,
    (graphicHeight - buffer) / diagramHeight,
  );
  const cx = (right + left) / 2;
  const cy = (bottom + top) / 2;
  const translateX = -cx * scale + graphicWidth / 2;
  const translateY = -cy * scale + graphicHeight / 2;
  for (const p of points) {
    markBit(
      graphic,
      Math.floor(p.x * scale + translateX),
      Math.floor(p.y * scale + translateY),
      stride,
    );
  }
}
