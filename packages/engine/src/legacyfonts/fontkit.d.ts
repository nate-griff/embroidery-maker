// Minimal typings for the parts of fontkit 3.0.0 that glyphSource.ts uses (the package ships none).
declare module 'fontkit/core' {
  export interface FontkitPathCommand {
    command: 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath';
    args: number[];
  }
  export interface FontkitGlyph {
    id: number;
    codePoints: number[];
    advanceWidth: number;
    path: { commands: FontkitPathCommand[] };
  }
  export interface FontkitPosition {
    xAdvance: number;
    yAdvance: number;
    xOffset: number;
    yOffset: number;
  }
  export interface FontkitFont {
    unitsPerEm: number;
    hhea: { ascent: number; descent: number };
    glyphForCodePoint(cp: number): FontkitGlyph;
    getGlyph(id: number): FontkitGlyph;
    layout(
      text: string,
      features?: Record<string, boolean>,
    ): { glyphs: FontkitGlyph[]; positions: FontkitPosition[] };
  }
  export function registerFormat(format: unknown): void;
  export function create(buffer: Uint8Array, postscriptName?: string): FontkitFont;
}
declare module 'fontkit/formats/WOFF2Font' {
  export const WOFF2Font: unknown;
}
