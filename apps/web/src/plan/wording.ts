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
