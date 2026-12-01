// Ported from legacy/Embroidery-Maker.html serialize, loadData (the original MVP, GPL-3.0-or-later)
import { strings } from '../strings';
import {
  FABRIC_IDS,
  HOOPS,
  emptyDoc,
  type DesignObject,
  type FabricId,
  type HoopId,
  type LocalDesignDoc,
  type RGB,
} from './model';

// STAGE-6 PLACEHOLDER
export class DesignFileError extends Error {
  constructor(message: string = strings.file.openError) {
    super(message);
    this.name = 'DesignFileError';
  }
}

// STAGE-6 PLACEHOLDER
export function serializeDesign(doc: LocalDesignDoc): string {
  return JSON.stringify({
    app: 'embroidery-maker',
    v: 1,
    name: doc.name,
    hoop: doc.hoop,
    fabric: doc.fabric,
    objects: doc.objects.map((o) => {
      const c: Record<string, unknown> = {};
      for (const k of Object.keys(o)) if (k[0] !== '_') c[k] = (o as Record<string, unknown>)[k];
      return c;
    }),
  });
}

/** Legacy's starting pen colour (S.color), used when an object has none. */
const DEFAULT_COLOR: RGB = [200, 30, 40];
/** Legacy's outline colour for new text and shapes. */
const DEFAULT_OUTLINE_COLOR: RGB = [20, 20, 20];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isRGB = (v: unknown): v is RGB =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
const finite = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);

// Only the fields drawing relies on; a missing optional field gets its legacy default elsewhere.
function checkObject(o: unknown): Record<string, unknown> {
  if (!isRecord(o) || typeof o.type !== 'string') throw new DesignFileError();
  const need = ['x', 'y'];
  if (o.type === 'text') need.push('size', 'rot');
  else if (o.type === 'shape') need.push('w', 'h', 'rot');
  for (const k of need) {
    if (k === 'rot' && o.rot === undefined) continue;
    if (!finite(o[k])) throw new DesignFileError();
  }
  return o;
}

// STAGE-6 PLACEHOLDER
// Like legacy's Open, only `app` is checked: a missing or other `v` is accepted (save always writes v:1).
export function parseDesign(text: string): LocalDesignDoc {
  let d: unknown;
  try {
    d = JSON.parse(text);
  } catch {
    throw new DesignFileError();
  }
  if (!isRecord(d) || d.app !== 'embroidery-maker') throw new DesignFileError();
  const base = emptyDoc();
  const rawObjects = d.objects === undefined ? [] : d.objects;
  if (!Array.isArray(rawObjects)) throw new DesignFileError();

  const objs = rawObjects.map(checkObject);
  const validId = (id: unknown): id is number =>
    typeof id === 'number' && Number.isInteger(id) && id > 0;
  const seen = new Set<number>();
  let next = objs.reduce((m, o) => (validId(o.id) ? Math.max(m, o.id) : m), 0) + 1;
  const objects = objs.map((o) => {
    const copy = { ...o };
    if (!validId(copy.id) || seen.has(copy.id)) copy.id = next++;
    seen.add(copy.id as number);
    if (copy.type === 'text' || copy.type === 'shape') {
      // A hand-edited or damaged file must still draw: fill what drawing reads with legacy's defaults.
      copy.rot ??= 0;
      if (!isRGB(copy.color)) copy.color = [...DEFAULT_COLOR];
      if (!isRGB(copy.outlineColor)) copy.outlineColor = [...DEFAULT_OUTLINE_COLOR];
      if (copy.type === 'text' && typeof copy.text !== 'string') copy.text = '';
    }
    return copy as unknown as DesignObject;
  });

  return {
    name: typeof d.name === 'string' && d.name ? d.name : base.name,
    hoop: HOOPS.some((h) => h.id === d.hoop) ? (d.hoop as HoopId) : base.hoop,
    fabric: FABRIC_IDS.includes(d.fabric as FabricId) ? (d.fabric as FabricId) : base.fabric,
    objects,
  };
}
