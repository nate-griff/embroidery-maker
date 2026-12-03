// User-facing words for engine codes. The engine speaks in codes; the app turns them into words here.
import type { ImportNote } from '@em/engine';
import { strings } from '../strings';

/** One plain sentence for an import note; a code with no wording of its own gets a generic one. */
export function importNoteText(note: ImportNote): string {
  switch (note.code) {
    case 'font-replaced':
      return strings.file.lettersReplaced(1);
    default:
      return strings.file.noteGeneric;
  }
}

/** The red flags after the estimate line, from a plan's warnings: outside the hoop, dense spots. */
export function estimateFlags(warnings: readonly { code: string }[], narrow: boolean): string[] {
  const flags: string[] = [];
  if (warnings.some((w) => w.code === 'outside-hoop')) flags.push(strings.est.outside(narrow));
  if (warnings.some((w) => w.code === 'dense-spots')) flags.push(strings.est.dense);
  return flags;
}
