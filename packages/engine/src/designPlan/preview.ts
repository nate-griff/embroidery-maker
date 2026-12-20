// Engine elements as drawable parts for the canvas (Stage 8a, R4): "Sews best" letters are drawn
// from the elements `inkstitchTextLetters` gives, with no GEOS on the main thread. A fill is an
// area of its rings, a satin the area between its rails, a stroke a line. Original code. Pure TS:
// no DOM, no GEOS.
import type { EngineElement } from '../elements/sequence';
import { flattenSubpaths } from '../geometry/flatten';
import type { Pt } from '../geometry/point';
import type { RGB } from '../plan/types';
import { classifySatin } from '../satin/rails';
import { SATIN_FLATTEN_TOL_MM } from '../satin/types';

/**
 * One drawable part. An area's `fillRule` is how to fill its rings: `evenodd` for a fill (shells
 * and holes, so letter counters stay open), `nonzero` for a satin.
 */
export type PreviewPart =
  | { kind: 'area'; rings: Pt[][]; rgb: RGB; fillRule: 'evenodd' | 'nonzero' }
  | {
      kind: 'line';
      lines: Pt[][];
      rgb: RGB;
      /**
       * `stroke` for a running stitch, which the planner counts as ink (buffered 0.2 mm, so a
       * word's outline and shadow take it in); `satin` for a satin that doesn't classify, which
       * it doesn't (#125).
       */
      from: 'stroke' | 'satin';
    };

/**
 * One part per element, in order: a fill is an `evenodd` area of its rings; a satin is a
 * `nonzero` area of rail 0 followed by rail 1 reversed (rails from `classifySatin`, flattened at
 * SATIN_FLATTEN_TOL_MM), or a line of its flattened subpaths when it doesn't classify; a stroke
 * is a line of its polylines. Each part carries its element's colour.
 */
export function elementsPreview(elements: EngineElement[]): PreviewPart[] {
  return elements.map((e): PreviewPart => {
    const rgb = e.color.rgb;
    if (e.kind === 'fill') return { kind: 'area', rings: e.rings, rgb, fillRule: 'evenodd' };
    if (e.kind === 'stroke') return { kind: 'line', lines: e.polylines, rgb, from: 'stroke' };
    const { rails } = classifySatin(e.subpaths, e.params);
    if (rails === null)
      return {
        kind: 'line',
        lines: flattenSubpaths(e.subpaths, SATIN_FLATTEN_TOL_MM),
        rgb,
        from: 'satin',
      };
    return {
      kind: 'area',
      rings: [[...rails[0], ...[...rails[1]].reverse()]],
      rgb,
      fillRule: 'nonzero',
    };
  });
}
