// Ported from Ink/Stitch v3.3.0 lib/lettering/font.py (GPL-3)
//
// Font metadata: `font.json` with the defaults Ink/Stitch applies (FO:160-202, L§1.2) and the
// kerning table pruned to what a bundle can reach (FO:481-493).

/** `font.json` after the defaults of FO:160-202. Keys stay snake_case, as upstream names them. */
export interface RawFontJson {
  name: string;
  description: string;
  font_license: string;
  keywords: string[];
  original_font: string;
  original_font_url: string;
  text_direction: string;
  default_variant: string;
  letter_case: string;
  default_glyph: string;
  leading: number;
  kerning_pairs: Record<string, number>;
  auto_satin: boolean;
  min_scale: number;
  max_scale: number;
  scale_cross_stitch_pattern: boolean;
  size: number;
  glyphs: string[];
  horiz_adv_x: Record<string, number>;
  horiz_adv_x_default: number | null;
  horiz_adv_x_space: number;
  reversible: boolean;
  sortable: boolean;
  /** Coerced to int: GJ writes them as strings, FO compares ints (L§1.2). */
  combine_at_sort_indices: number[];
}

/** Drops a leading byte-order mark (tt_directors' LICENSE has one, #45). */
export const stripBom = (t: string): string => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

/** `keywords` is a JSON list in the installed fonts; upstream's default is the string `''`. */
function keywordList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string') {
    return v
      .split(',')
      .map((k) => k.trim())
      .filter((k) => k !== '');
  }
  return [];
}

function jsonType(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

/** Parses `font.json` text (a leading BOM is stripped) and applies the upstream defaults. */
export function readFontJson(text: string): RawFontJson {
  const parsed: unknown = JSON.parse(stripBom(text));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('font.json must be a JSON object');
  }
  const j = parsed as Record<string, unknown>;
  // A present key must have the default's JSON type (a null default takes a number too), so a
  // malformed font.json fails here with the key's name rather than deep in the build (#45).
  const get = <T>(key: string, dflt: T, also?: (v: unknown) => boolean): T => {
    if (!Object.hasOwn(j, key)) return dflt;
    const v = j[key];
    if (!(also?.(v) ?? false) && jsonType(v) !== jsonType(dflt)) {
      throw new Error(`font.json: ${key} must be ${jsonType(dflt)}, not ${jsonType(v)}`);
    }
    return v as T;
  };
  const isString = (v: unknown) => typeof v === 'string';
  const isNumber = (v: unknown) => typeof v === 'number';
  const indices = get<unknown[]>('combine_at_sort_indices', []);
  return {
    name: get('name', ''),
    description: get('description', ''),
    font_license: get('font_license', 'SIL Open Font License v1.1'),
    keywords: keywordList(get<unknown>('keywords', '', Array.isArray)),
    original_font: get('original_font', ''),
    original_font_url: get('original_font_url', ''),
    text_direction: get('text_direction', 'ltr'),
    default_variant: get('default_variant', 'ltr'),
    letter_case: get('letter_case', ''),
    default_glyph: get('default_glyph', '�'),
    leading: get('leading', 100),
    kerning_pairs: get('kerning_pairs', {}),
    auto_satin: get('auto_satin', true),
    min_scale: get('min_scale', 1),
    max_scale: get('max_scale', 1),
    scale_cross_stitch_pattern: get('scale_cross_stitch_pattern', false),
    size: get('size', 0),
    glyphs: get('glyphs', []),
    horiz_adv_x: get('horiz_adv_x', {}),
    horiz_adv_x_default: get<number | null>('horiz_adv_x_default', null, isNumber),
    horiz_adv_x_space: get('horiz_adv_x_space', 20),
    reversible: get('reversible', true),
    sortable: get('sortable', false),
    combine_at_sort_indices: indices.map((v) => {
      const n = isString(v) || isNumber(v) ? Number(v) : NaN;
      if (!Number.isInteger(n))
        throw new Error('font.json: combine_at_sort_indices must hold ints');
      return n;
    }),
  };
}

/**
 * Keeps the kerning of every ordered pair of `glyphNames` (FO:481-493): `pairs['a b']`, else the
 * legacy `pairs[a + b]`, else 0. Non-zero values are stored as `'a b'`.
 *
 * Kerning belongs to the font, not to a variant, and the ltr and rtl variants have different
 * glyph names, so the caller passes the union of both variants' names (Task 5).
 */
export function pruneKerning(
  pairs: Record<string, number>,
  glyphNames: readonly string[],
): Record<string, number> {
  const out: Record<string, number> = {};
  const names = [...new Set(glyphNames)];
  for (const a of names) {
    for (const b of names) {
      const key = `${a} ${b}`;
      // Own keys only: a legacy key like 'to' + 'String' must not read Object.prototype (#45).
      const own = (k: string): number | undefined =>
        Object.hasOwn(pairs, k) ? pairs[k] : undefined;
      const value = own(key) ?? own(a + b) ?? 0;
      if (value !== 0) out[key] = value;
    }
  }
  return out;
}
