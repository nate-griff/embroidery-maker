// Ported from legacy/Embroidery-Maker.html serialize, loadData (the original MVP, GPL-3.0-or-later)
// Save and Open go through the engine's v4 design file: it migrates older versions, repairs what it
// can and refuses the rest (InvalidDesignError), which Open turns into a DesignFileError.
import {
  DESIGN_VERSION,
  readDesignFile,
  writeDesignFile,
  type DesignDoc,
  type ImportNote,
} from '@em/engine';
import { strings } from '../strings';
import { freezeData } from './clone';
import type { DesignObject, LocalDesignDoc } from './model';

export class DesignFileError extends Error {
  constructor(message: string = strings.file.openError, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DesignFileError';
  }
}

/** The editor's document as the engine's: adds `app` and the version, drops keys starting `_`. */
export function toDesignDoc(doc: LocalDesignDoc): DesignDoc {
  return {
    app: 'embroidery-maker',
    v: DESIGN_VERSION,
    name: doc.name,
    hoop: doc.hoop,
    fabric: doc.fabric,
    objects: doc.objects.map((o) => {
      const c: Record<string, unknown> = {};
      for (const k of Object.keys(o))
        if (k[0] !== '_') c[k] = (o as unknown as Record<string, unknown>)[k];
      return c;
    }) as unknown as DesignDoc['objects'],
  };
}

export function fromDesignDoc(d: DesignDoc): LocalDesignDoc {
  return {
    name: d.name,
    hoop: d.hoop,
    fabric: d.fabric,
    // Stitch data is frozen here and shared by every later copy of the doc (doc/clone).
    objects: d.objects.map((o) =>
      o.type === 'stitches' ? { ...o, data: freezeData(o.data) } : o,
    ) as unknown as DesignObject[],
  };
}

export function serializeDesign(doc: LocalDesignDoc): string {
  return writeDesignFile(toDesignDoc(doc));
}

/** Open a design file of any known version. `from` is the file's version before migration. */
export function parseDesign(text: string): {
  doc: LocalDesignDoc;
  notes: ImportNote[];
  from: number;
} {
  try {
    const { doc, notes, from } = readDesignFile(text);
    return { doc: fromDesignDoc(doc), notes, from };
  } catch (cause) {
    throw new DesignFileError(fromNewerApp(text) ? strings.file.newer : strings.file.openError, {
      cause,
    });
  }
}

/** A design file from this app with a version newer than it reads. */
function fromNewerApp(text: string): boolean {
  try {
    const d = JSON.parse(text) as { app?: unknown; v?: unknown } | null;
    return d?.app === 'embroidery-maker' && typeof d.v === 'number' && d.v > DESIGN_VERSION;
  } catch {
    return false;
  }
}
