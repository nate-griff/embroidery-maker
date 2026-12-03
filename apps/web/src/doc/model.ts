// Ported from legacy/Embroidery-Maker.html COLORS, newText, newShape (the original MVP, GPL-3.0-or-later)
// The editor's document types are the engine's design model (packages/engine/src/design, Stage 6).
// Pictures stay opaque here until Stage 9 draws them, and Save/Open
// (doc/file.ts) write and read the engine's design file.
import {
  FABRIC_IDS,
  HOOPS,
  LEGACY_HOOP_IDS,
  hoopById,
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
export type { Density, FabricId, Hoop, HoopId, RGB, StitchChoice } from '@em/engine';

/** the legacy app's pen palette (legacy COLORS): the colours the editor offers. */
export const COLORS: readonly RGB[] = [
  [20, 20, 20],
  [95, 95, 95],
  [165, 165, 165],
  [250, 250, 250],
  [245, 232, 205],
  [205, 170, 125],
  [140, 90, 50],
  [200, 30, 40],
  [130, 20, 30],
  [240, 110, 95],
  [240, 150, 180],
  [175, 50, 120],
  [245, 130, 30],
  [250, 205, 60],
  [205, 160, 40],
  [150, 205, 90],
  [45, 140, 60],
  [25, 80, 45],
  [40, 150, 150],
  [150, 200, 240],
  [50, 100, 200],
  [25, 35, 95],
  [120, 65, 165],
  [195, 165, 225],
  [85, 50, 25],
  [250, 205, 215],
  [255, 235, 150],
  [180, 225, 215],
];

/** Engine text, plus the editor's runtime fit size (keys starting `_` are never saved). */
export type TextObject = EngineTextObject & { _fit?: number };

export type ShapeObject = EngineShapeObject;

export type StitchesObject = EngineStitchesObject;

/** An object the editor keeps but doesn't draw yet (pictures, until Stage 9). */
export interface OpaqueObject {
  id: number;
  type: string;
  x: number;
  y: number;
  [k: string]: unknown;
}

export type DesignObject = TextObject | ShapeObject | StitchesObject | OpaqueObject;

export const isText = (o: DesignObject): o is TextObject => o.type === 'text';

export const isShape = (o: DesignObject): o is ShapeObject => o.type === 'shape';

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
