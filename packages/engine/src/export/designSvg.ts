// "Save for Ink/Stitch (.svg)" for the whole design (Stage 6b, spec §6.6, #44): every planned
// object's engine elements as Ink/Stitch paths, in the 6a export's document (`inkstitchDocument`:
// the hoop as the page, the svg version metadata, colour groups in stitch order). So borders and
// appliqué edges are the satin columns the engine stitches, not 6a's approximations, and text is
// its letters' paths.
//
// - Objects in layer order, bottom first (R4); consecutive same-colour paths share a colour group,
//   a colour that comes back gets a new one.
// - A text object's paths are a group (spec §6.6: Ink/Stitch can't re-letter our text), one per run
//   of one colour, labelled with the text (line breaks kept).
// - An appliqué's placement and tack-down runs carry `stop_after`, where planDesign stops.
// - A picture is written as its traced regions, as the planner stitches them (Stage 9).
// - Notes, as the 6a export's: an imported stitch file (R9) has no elements, `stitches-not-exported`;
//   a shape whose outline is unknown, `unknown-shape`; a shape with no area to stitch,
//   `empty-shape`; a text whose font doesn't load, `text-not-exported`; an object the planner
//   couldn't plan (`object-not-planned`), `object-not-exported`. Hidden objects are left out
//   silently.
// - A fabric's holding line (edgeRun) is a running-stitch path before the region it holds, in its
//   colour, as the 6a export writes it.
//
// Coordinates: the planner's hoop-centred mm, moved so the hoop's top-left is 0,0, as in 6a.
// Original code.
import { hoopById } from '../design/hoops';
import { isShape, isStitches, isText, type DesignDoc, type ShapeObject } from '../design/types';
import type { EngineElement } from '../elements/sequence';
import { planObjects } from '../designPlan/plan';
import { transformElements } from '../designPlan/geometry';
import type { PlanOptions, PlannedDesignObject } from '../designPlan/types';
import { elementsToPaths } from './elementsSvg';
import {
  attrEscape,
  hex,
  inkstitchDocument,
  type ExportNote,
  type InkstitchExport,
  type SvgItem,
} from './inkstitchSvg';

/**
 * Whether a shape asks to be stitched at all (filled, bordered, an outline or an appliqué), so that
 * planning it to nothing means it has no area: a traced shape that the words above clear is not
 * empty, it is cleared (Stage 9 R6).
 */
const asksForStitches = (o: ShapeObject): boolean => {
  if (o.traced) return false;
  const choice = o.stitch ?? 'auto';
  return o.filled || o.outline || choice === 'outline' || choice === 'applique';
};

/**
 * The planned design as an Ink/Stitch SVG, with notes on what was left out. Rejects as
 * `planObjects` does (an `AbortError` when `opts.signal` aborts).
 */
export async function planDesignSvg(doc: DesignDoc, opts: PlanOptions): Promise<InkstitchExport> {
  return designSvgFrom(doc, await planObjects(doc, opts));
}

/**
 * `planned` (from `planObjects` of `doc`) as an Ink/Stitch SVG, with notes on what was left out,
 * so one `planObjects` result serves the plan and the export (8a R3).
 */
export function designSvgFrom(doc: DesignDoc, planned: PlannedDesignObject[]): InkstitchExport {
  const hoop = hoopById(doc.hoop);
  const notes: ExportNote[] = [];
  const items: SvgItem[] = [];

  for (const p of planned) {
    const o = p.object;
    if (isStitches(o)) notes.push({ code: 'stitches-not-exported', objectId: o.id });
    for (const w of p.warnings) {
      if (w.code === 'shape-outline-unknown') notes.push({ code: 'unknown-shape', objectId: o.id });
      if (w.code === 'font-unavailable') notes.push({ code: 'text-not-exported', objectId: o.id });
      if (w.code === 'object-not-planned')
        notes.push({ code: 'object-not-exported', objectId: o.id });
    }
    if (p.elements.length === 0) {
      if (isShape(o) && p.warnings.length === 0 && asksForStitches(o))
        notes.push({ code: 'empty-shape', objectId: o.id });
      continue;
    }

    // the appliqué stops on their elements, as planDesign flags them
    const flagged = p.elements.map((e, i): EngineElement =>
      p.stops.some((s) => s.afterElement === i) ? { ...e, stopAfter: true } : e,
    );
    const placed = transformElements(flagged, [1, 0, 0, 1, hoop.w / 2, hoop.h / 2]);
    let n = 0;
    const paths: SvgItem[] = [];
    elementsToPaths(placed, {
      id: () => `o${o.id}-${n++}`,
      add: (color, xml) => paths.push({ color, xml }),
    });
    if (!isText(o)) {
      items.push(...paths);
      continue;
    }
    // a text: its paths as groups, one per run of one colour
    const runs: SvgItem[][] = [];
    for (const path of paths) {
      const run = runs[runs.length - 1];
      if (run && hex(run[0]!.color) === hex(path.color)) run.push(path);
      else runs.push([path]);
    }
    runs.forEach((run, i) =>
      items.push({
        color: run[0]!.color,
        xml: `<g id="o${o.id}-text-${i}" inkscape:label="${attrEscape(o.text)}">\n${run.map((r) => `        ${r.xml}`).join('\n')}\n      </g>`,
      }),
    );
  }

  return { svg: inkstitchDocument(doc.name, hoop, items), notes };
}
