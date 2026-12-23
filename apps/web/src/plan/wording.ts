// User-facing words for engine codes. The engine speaks in codes; the app turns them into words here.
// Sentences from legacy's estimate panel (renderPanel) are kept as written; the rest follow the legacy app's voice.
import type { ExportNote, ImportNote, PlanWarning, StopKind } from '@em/engine';
import { layerName } from '../doc/layerName';
import type { LocalDesignDoc } from '../doc/model';
import { fontLabel, isKnownFont } from '../fonts/catalog';
import { strings } from '../strings';

/** How a warning names an object: as the layers panel does. */
export interface WordingContext {
  label(objectId: number): string;
}

export function wordingContext(doc: LocalDesignDoc): WordingContext {
  return {
    label: (id) => {
      const o = doc.objects.find((q) => q.id === id);
      return o ? layerName(o) : strings.warn.unknownItem;
    },
  };
}

/** One plain sentence for an import note; only a replaced font speaks, the other repairs are silent. */
export function importNoteText(note: ImportNote): string | null {
  switch (note.code) {
    case 'font-replaced':
      return strings.file.lettersReplaced(1);
    case 'unknown-object':
    case 'id-replaced':
    case 'bitmap-repaired':
    case 'field-dropped':
      return null;
    default: {
      const never: never = note.code;
      return never;
    }
  }
}

/** The red flags after the estimate line, from a plan's warnings: outside the hoop, dense spots. */
export function estimateFlags(warnings: readonly { code: string }[], narrow: boolean): string[] {
  const flags: string[] = [];
  if (warnings.some((w) => w.code === 'outside-hoop')) flags.push(strings.est.outside(narrow));
  if (warnings.some((w) => w.code === 'dense-spots')) flags.push(strings.est.dense);
  return flags;
}

/** Per-item warnings that mean the item, or part of it, was left out of the stitches (#71). */
const LEFT_OUT = new Set([
  'object-not-planned',
  'shape-outline-unknown',
  'font-unavailable',
  'missing-glyphs',
  'outline-dropped',
]);

/**
 * True when a warning says an item was left out (a letter style that didn't load, a shape or a
 * word the planner couldn't stitch), so a plan with no stitches is "couldn't be stitched", not
 * "nothing in the hoop". A note that still sews (letters below their size, a fallback outline)
 * is no reason (#71).
 */
export function somethingLeftOut(warnings: readonly { code: string }[]): boolean {
  return warnings.some((w) => 'objectId' in w && LEFT_OUT.has(w.code));
}

const chars = (list: readonly string[]) => list.join(' ');

/** A planner warning in words, or null for one that is only a stats line. */
export function warningText(w: PlanWarning, ctx: WordingContext): string | null {
  const t = strings.warn;
  switch (w.code) {
    case 'tiny-stitches-removed':
      return null;
    case 'dense-spots':
      return t.dense(w.count, w.worst);
    case 'outside-hoop':
      return t.outside;
    case 'small-letters':
      return t.smallLetters(ctx.label(w.objectId));
    case 'thin-strokes':
      return t.thinLines(ctx.label(w.objectId));
    case 'object-not-planned':
      return w.reason === 'too-complex'
        ? t.notPlanned(ctx.label(w.objectId))
        : t.notStitchable(ctx.label(w.objectId));
    case 'shape-outline-unknown':
      return t.shapeUnknown(ctx.label(w.objectId));
    case 'font-unavailable':
      return isKnownFont(w.font)
        ? t.fontUnavailable(ctx.label(w.objectId), fontLabel(w.font))
        : t.fontUnknown(ctx.label(w.objectId));
    case 'missing-glyphs':
      return t.missingLetters(ctx.label(w.objectId), chars(w.chars));
    case 'hairlines':
      return t.hairlines(ctx.label(w.objectId), chars(w.chars));
    case 'scale-below-min':
      return t.tooSmall(ctx.label(w.objectId));
    case 'scale-above-max':
      return t.tooBig(ctx.label(w.objectId));
    case 'path-too-short':
      return t.pathTooShort(ctx.label(w.objectId));
    case 'outline-fallback':
      return t.outlineFallback(ctx.label(w.objectId));
    case 'outline-dropped':
      return w.reason === 'hole-too-small'
        ? t.holeDropped(ctx.label(w.objectId))
        : t.outlineDropped(ctx.label(w.objectId));
    default: {
      const never: never = w;
      return never;
    }
  }
}

/** What the file for other embroidery software leaves out, and why. */
export function exportNoteText(n: ExportNote, ctx: WordingContext): string {
  const t = strings.exportNotes;
  const x = ctx.label(n.objectId);
  switch (n.code) {
    case 'text-not-exported':
      return t.text(x);
    case 'object-not-exported':
      return t.notExported(x);
    case 'stitches-not-exported':
      return t.stitches(x);
    case 'unknown-shape':
      return t.unknownShape(x);
    case 'empty-shape':
      return t.emptyShape(x);
    case 'satin-as-fill':
      return t.satinAsFill(x);
    case 'applique-as-fill':
      return t.appliqueAsFill(x);
    default: {
      const never: never = n.code;
      return never;
    }
  }
}

/** An appliqué stop as the step to do at the machine; `color` is the fabric's everyday colour name. */
export function appliqueStep(kind: StopKind, color: string): string {
  switch (kind) {
    case 'applique-placement':
      return strings.applique.place(color);
    case 'applique-tackdown':
      return strings.applique.tack;
    default: {
      const never: never = kind;
      return never;
    }
  }
}

/** Legacy's note about a very trim-heavy design (more than 150 trims). */
export function trimsNote(trims: number): string | null {
  return trims > 150 ? strings.warn.trims(trims) : null;
}
