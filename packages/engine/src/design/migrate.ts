// Versioned migrations for design files. A file's version is its `v` (legacy files say 1, or have
// none). Each step upgrades a file record from one version to the next; after the last step the
// record is normalized and validated at the current version (`normalizeDesign`).
//
// To add version N + 1: bump DESIGN_VERSION, add MIGRATIONS[N] that turns a version-N record into a
// version-(N + 1) one (keep it a plain-record transform; never import UI code), extend
// normalizeDesign for any new field, and add a round-trip test from a version-N file.
import { InvalidDesignError } from '../errors';
import { normalizeDesign, type ImportNote } from './validate';
import { fontFamilyOf } from './fontIds';
import { DESIGN_APP, DESIGN_VERSION, type DesignDoc } from './types';

type Rec = Record<string, unknown>;

/**
 * Step from version `key` to `key + 1`; it may add import notes. A note's `index` is the object's
 * place in the file's `objects` list (not an argument of the step); normalizeDesign later points
 * its ids at the objects' final ids.
 */
export const MIGRATIONS: Readonly<Record<number, (d: Rec, notes: ImportNote[]) => Rec>> = {
  // v1 (the legacy file) to v2: the same shape. Version 2 marks a file written by this engine,
  // after normalizeDesign has filled defaults, fixed ids and checked bitmap runs, so later steps
  // (for example legacy font names to font ids) know where they start.
  1: (d) => ({ ...d, v: 2 }),
  // v2 to v3: text objects name a font by id in either catalog. A name in neither (a legacy font
  // this app does not ship) becomes `fredoka`, with a `font-replaced` note. Other objects pass.
  2: (d, notes) => ({
    ...d,
    v: 3,
    ...(Array.isArray(d.objects)
      ? {
          objects: d.objects.map((o: unknown, index: number) => {
            if (typeof o !== 'object' || o === null) return o;
            const t = o as Rec;
            if (t.type !== 'text' || typeof t.font !== 'string' || !t.font) return o;
            if (fontFamilyOf(t.font)) return o;
            notes.push({
              code: 'font-replaced',
              index,
              ...(Number.isInteger(t.id) ? { objectId: t.id as number } : {}),
              from: t.font,
              to: 'fredoka',
            });
            return { ...t, font: 'fredoka' };
          }),
        }
      : {}),
  }),
  // v3 to v4: the same shape. Version 4 marks files that may name a custom hoop (`<w>x<h>` mm);
  // an older app would open those on the default hoop.
  3: (d) => ({ ...d, v: 4 }),
};

export interface DesignImport {
  doc: DesignDoc;
  notes: ImportNote[];
  /** The file's version before migration. */
  from: number;
}

/** The version a file record says it has: legacy files without a usable `v` are version 1. */
export function fileVersion(d: Rec): number {
  const v = d.v;
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : 1;
}

/** Migrate a parsed design file of any known version to a current DesignDoc. */
export function migrateDesign(file: unknown): DesignImport {
  if (typeof file !== 'object' || file === null || Array.isArray(file))
    throw new InvalidDesignError('not a design file');
  let d = file as Rec;
  if (d.app !== DESIGN_APP) throw new InvalidDesignError('not a design from this app');
  const from = fileVersion(d);
  if (from > DESIGN_VERSION)
    throw new InvalidDesignError(
      `made by a newer version (file v${from}, this app v${DESIGN_VERSION})`,
    );
  const notes: ImportNote[] = [];
  for (let v = from; v < DESIGN_VERSION; v++) d = MIGRATIONS[v]!(d, notes);
  return { doc: normalizeDesign(d, notes), notes, from };
}
