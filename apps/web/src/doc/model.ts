// Ported from legacy/Embroidery-Maker.html HOOPS, COLORS, FABRICS, newText, newShape (the original MVP, GPL-3.0-or-later)
import { strings } from '../strings';

// STAGE-6 PLACEHOLDER
export type RGB = [number, number, number];

// STAGE-6 PLACEHOLDER
export type HoopId = 'small' | 'medium' | 'oval' | 'maxi' | 'jumbo';

// STAGE-6 PLACEHOLDER
export interface Hoop {
  id: HoopId;
  w: number;
  h: number;
}

// STAGE-6 PLACEHOLDER
export const HOOPS: readonly Hoop[] = [
  { id: 'small', w: 50, h: 72 },
  { id: 'medium', w: 100, h: 130 },
  { id: 'oval', w: 145, h: 255 },
  { id: 'maxi', w: 210, h: 400 },
  { id: 'jumbo', w: 260, h: 400 },
];

// STAGE-6 PLACEHOLDER
export function hoopById(id: string): Hoop {
  return HOOPS.find((h) => h.id === id) ?? HOOPS[1]!;
}

// STAGE-6 PLACEHOLDER
export type FabricId = 'woven' | 'knit' | 'fleece' | 'towel';

// STAGE-6 PLACEHOLDER
export const FABRIC_IDS: readonly FabricId[] = ['woven', 'knit', 'fleece', 'towel'];

// STAGE-6 PLACEHOLDER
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

// STAGE-6 PLACEHOLDER
export type StitchChoice = 'auto' | 'satin' | 'fill' | 'outline' | 'applique';

// STAGE-6 PLACEHOLDER
export type Density = 'light' | 'normal' | 'dense';

// STAGE-6 PLACEHOLDER
export interface TextObject {
  id: number;
  type: 'text';
  x: number;
  y: number;
  rot: number;
  flip?: boolean;
  hidden?: boolean;
  text: string;
  font: string;
  size: number;
  color: RGB;
  arch: number;
  filled: boolean;
  outline: boolean;
  outlineColor: RGB;
  outlineW: number;
  shadow: boolean;
  shadowColor: RGB;
  spacing?: number;
  radius?: number;
  stitch?: StitchChoice;
  density?: Density;
  _fit?: number;
}

// STAGE-6 PLACEHOLDER
export interface ShapeObject {
  id: number;
  type: 'shape';
  x: number;
  y: number;
  rot: number;
  flip?: boolean;
  hidden?: boolean;
  kind: string;
  w: number;
  h: number;
  color: RGB;
  filled: boolean;
  outline: boolean;
  outlineColor: RGB;
  outlineW: number;
  pts?: [number, number][];
  /** A traced shape with holes: several closed rings, points from -0.5..0.5 (drawn evenodd). */
  rings?: [number, number][][];
  /** The hole of a `band` (ring) as a fraction of its size; legacy default 0.75. */
  inner?: number;
  smooth?: boolean;
  stitch?: StitchChoice;
  density?: Density;
}

// STAGE-6 PLACEHOLDER
export interface OpaqueObject {
  id: number;
  type: string;
  x: number;
  y: number;
  [k: string]: unknown;
}

// STAGE-6 PLACEHOLDER
export type DesignObject = TextObject | ShapeObject | OpaqueObject;

// STAGE-6 PLACEHOLDER
export const isText = (o: DesignObject): o is TextObject => o.type === 'text';

// STAGE-6 PLACEHOLDER
export const isShape = (o: DesignObject): o is ShapeObject => o.type === 'shape';

// STAGE-6 PLACEHOLDER
export interface LocalDesignDoc {
  name: string;
  hoop: HoopId;
  fabric: FabricId;
  objects: DesignObject[];
}

// STAGE-6 PLACEHOLDER
export function emptyDoc(): LocalDesignDoc {
  return { name: strings.defaultName, hoop: 'medium', fabric: 'woven', objects: [] };
}
