// The lettering font bundle: what the font builder (packages/engine/scripts/fonts) writes to
// apps/web/public/fonts/inkstitch/<id>/ and what the runtime reads. Types and constants only.
//
// Glyph data is px (Ink/Stitch glyph units, 96 per inch) until rendering scales it to mm.

export const FONT_BUNDLE_VERSION = 1;

/** The picker tag for fonts whose licence forbids commercial use (never-break rule 5). */
export const PERSONAL_USE_TAG = 'Personal use only';

export type BundleVariant = 'ltr' | 'rtl';

export type FontGroup = 'bold-sans' | 'serif' | 'script' | 'monogram' | 'small';

interface ElementBase {
  /** Absolute M/L/C/Z path data in glyph px. */
  d: string;
  /** The thread colour, `#rrggbb`. */
  color: string;
  /** Every `inkstitch:*` attribute after the svg version 4 migration, keys prefixed. */
  attrs: Record<string, string>;
  /** A `trim` command or `inkstitch:trim_after` (EL:770-773). */
  trimAfter?: true;
  /** A `stop` command or `inkstitch:stop_after` (EL:770-773). */
  stopAfter?: true;
}

export type BundleElement =
  | (ElementBase & { kind: 'stroke' | 'fill' })
  | (ElementBase & {
      kind: 'satin';
      /** The `starting_point` command position, glyph px (L§3.3). */
      startingPoint?: [number, number];
      /** The `ending_point` command position, glyph px (L§3.3). */
      endingPoint?: [number, number];
    });

export interface BundleGlyph {
  name: string;
  width: number;
  minX: number;
  baseline: number;
  bbox: [number, number, number, number];
  elements: BundleElement[];
}

// Arrays: glyph order matters (FV:160-162) and JS reorders integer-like keys.
export interface GlyphsFile {
  bundleVersion: 1;
  fontId: string;
  variants: { ltr: BundleGlyph[]; rtl?: BundleGlyph[] };
}

export interface FontMeta {
  bundleVersion: 1;
  id: string;
  name: string;
  description: string;
  keywords: string[];
  license: string;
  commercialUse: boolean;
  noDerivatives: boolean;
  originalFont: string;
  originalFontUrl: string;
  reversible: boolean;
  letterCase: '' | 'upper' | 'lower';
  defaultGlyph: string;
  leadingPx: number;
  wordSpacingPx: number;
  horizAdvX: Record<string, number>;
  horizAdvXDefault: number | null;
  /** `"<left> <right>"` → px. */
  kerning: Record<string, number>;
  minScale: number;
  maxScale: number;
  sizeMM: number;
}

export interface CatalogEntry {
  id: string;
  name: string;
  group: FontGroup;
  license: string;
  commercialUse: boolean;
  tag: typeof PERSONAL_USE_TAG | null;
  sizeMM: number;
  minScale: number;
  maxScale: number;
  letterCase: '' | 'upper' | 'lower';
  reversible: boolean;
  glyphCount: number;
  bytes: number;
  /**
   * Hex content hash of the font's `font.json` and `glyphs.json` (the builder writes it,
   * scripts/fonts/hash.ts). The app puts it in the fetch URL, so a rebuilt font is never served
   * from a stale cache (#49).
   */
  hash: string;
  /**
   * #68: only on a font really made in several colours (`fontColors` in lettering/fontColors.ts,
   * worked out by the builder from the glyphs): its colours, `#rrggbb`, colour 1 first.
   */
  colors?: string[];
}

export interface Catalog {
  bundleVersion: 1;
  inkstitchVersion: '3.3.0';
  defaultFont: string;
  fonts: CatalogEntry[];
}
