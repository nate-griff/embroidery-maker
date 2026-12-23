// Ported from legacy/Embroidery-Maker.html COLORS, newText, newShape (the original MVP, GPL-3.0-or-later)
// The editor's document types are the engine's design model (packages/engine/src/design, Stage 6).
// Save/Open (doc/file.ts) write and read the engine's design file (v4), migrating older ones.
import {
  FABRIC_IDS,
  HOOPS,
  LEGACY_HOOP_IDS,
  PEN_COLORS,
  hoopById,
  type BitmapObject as EngineBitmapObject,
  type FabricId,
  type HoopId,
  type RGB,
  type ShapeObject as EngineShapeObject,
  type StitchesObject as EngineStitchesObject,
  type TextObject as EngineTextObject,
} from '@em/engine';
import { strings } from '../strings';

/** A hoop's name: its worded name, or "Your hoop" for a custom size. */
export function hoopName(id: HoopId): string {
  return (strings.hoops as Record<string, string>)[id] ?? strings.hoopCustom.name;
}

export { FABRIC_IDS, HOOPS, LEGACY_HOOP_IDS, hoopById };
export type { ClearUnder, Density, FabricId, Hoop, HoopId, RGB, StitchChoice } from '@em/engine';

/** the legacy app's pen palette (legacy COLORS): the colours the editor offers (the engine's `PEN_COLORS`, #68). */
export const COLORS: readonly RGB[] = PEN_COLORS;

/** Engine text, plus the editor's runtime fit size (keys starting `_` are never saved). */
export type TextObject = EngineTextObject & { _fit?: number };

export type ShapeObject = EngineShapeObject;

export type StitchesObject = EngineStitchesObject;

export type BitmapObject = EngineBitmapObject;

export type DesignObject = TextObject | ShapeObject | BitmapObject | StitchesObject;

export const isText = (o: DesignObject): o is TextObject => o.type === 'text';

export const isShape = (o: DesignObject): o is ShapeObject => o.type === 'shape';

export const isBitmap = (o: DesignObject): o is BitmapObject => o.type === 'bitmap';

export const isStitches = (o: DesignObject): o is StitchesObject => o.type === 'stitches';

export interface LocalDesignDoc {
  name: string;
  hoop: HoopId;
  fabric: FabricId;
  objects: DesignObject[];
}

export function emptyDoc(): LocalDesignDoc {
  return { name: strings.defaultName, hoop: 'medium', fabric: 'woven', objects: [] };
}
