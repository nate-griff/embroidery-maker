// The design document (Stage 6): what the editor saves, opens and hands to the planner.
// Mirrors the legacy app's objects (legacy/Embroidery-Maker.html newText, newShape, finishPen, the
// picture wizard's bitmaps and importStitchFile's stitch objects; the original MVP, GPL-3.0-or-later).
//
// The document holds only JSON values (no typed arrays, no class instances), so it can go to
// IndexedDB, undo snapshots, structuredClone and a worker unchanged. Positions and sizes are float mm,
// origin at the hoop centre, y down; rotations are degrees.
import type { RGB } from '../plan/types';
import type { FabricId } from './fabrics';
import type { HoopId } from './hoops';

/** The schema version this engine writes. Version 1 is the legacy app's file. */
export const DESIGN_VERSION = 4;

/** The `app` tag of every design file, legacy and new. */
export const DESIGN_APP = 'embroidery-maker';

/** the legacy app's per-object stitch choice (legacy `o.stitch`; missing means `auto`). */
export type StitchChoice = 'auto' | 'satin' | 'fill' | 'outline' | 'applique';
export const STITCH_CHOICES: readonly StitchChoice[] = [
  'auto',
  'satin',
  'fill',
  'outline',
  'applique',
];

/** the legacy app's per-object density (legacy `o.density`; missing means `normal`). */
export type Density = 'light' | 'normal' | 'dense';
export const DENSITIES: readonly Density[] = ['light', 'normal', 'dense'];

/** What legacy text does to a picture behind it (`clearUnder`; missing means nothing is cleared). */
export type ClearUnder = 'box' | 'letters' | 'keep';

/** Fields every object has. Keys starting `_` are runtime-only and never saved. */
export interface ObjectBase {
  /** Unique positive integer within the document. */
  id: number;
  x: number;
  y: number;
  /** Degrees, clockwise (y down). */
  rot: number;
  /** Mirrored left to right. */
  flip?: boolean;
  hidden?: boolean;
  stitch?: StitchChoice;
  density?: Density;
}

export interface TextObject extends ObjectBase {
  type: 'text';
  text: string;
  /** A font id. An id in the legacy app's catalog (`fredoka`, ...) or the Ink/Stitch one; import maps unknown legacy names to `fredoka`. */
  font: string;
  /** Font size in mm (letter height is about 0.7 of it, as legacy measures). */
  size: number;
  color: RGB;
  /** Arch amount, legacy units (0 = straight). */
  arch: number;
  filled: boolean;
  outline: boolean;
  outlineColor: RGB;
  /** Outline width in mm. */
  outlineW: number;
  shadow: boolean;
  shadowColor: RGB;
  spacing?: number;
  radius?: number;
  clearUnder?: ClearUnder;
  /**
   * #68: a "Sews best" font made in several colours sews in them: colour 1 in `color`, the others
   * matched to the nearest palette thread, colour sorted. Missing means on; `false` sews every
   * letter in `color`. Other fonts ignore it.
   */
  fontColors?: boolean;
}

export interface ShapeObject extends ObjectBase {
  type: 'shape';
  /** A library shape name, a basic shape, `band` (a ring) or `custom` (pen-drawn or traced). */
  kind: string;
  w: number;
  h: number;
  color: RGB;
  filled: boolean;
  outline: boolean;
  outlineColor: RGB;
  /** Border width in mm. */
  outlineW: number;
  /** A `custom` shape's points, from -0.5..0.5 of w and h. */
  pts?: [number, number][];
  /** A traced `custom` shape with holes: several closed rings (drawn evenodd), -0.5..0.5. */
  rings?: [number, number][][];
  /** The hole of a `band` as a fraction of its size; legacy default 0.75. */
  inner?: number;
  /** Draw `custom` points as a smooth closed curve. */
  smooth?: boolean;
  /** Made by the picture wizard's "Trace into shapes". */
  traced?: boolean;
}

/**
 * A paintable picture: a label per pixel and a palette, as legacy keeps it. `labels` is run-length
 * encoded, `[label, count, label, count, ...]`, counts adding up to `w × h`; -1 is an empty pixel.
 * Use `decodeLabels` / `encodeLabels` to work on pixels.
 */
export interface BitmapObject extends ObjectBase {
  type: 'bitmap';
  name?: string;
  /** Size in pixels. */
  w: number;
  h: number;
  palette: RGB[];
  labels: number[];
  /** Width on the fabric in mm; the height follows the pixel aspect. */
  mmW: number;
  /**
   * The Brush's Drawing (#110: marked on the object, not found by its name). Files from before
   * the marker, and legacy files, name it `LEGACY_DRAWING_NAME`; opening one marks it.
   */
  drawing?: boolean;
}

/** The name legacy (and this app before #110) gave the Brush's Drawing, the only way to know it. */
export const LEGACY_DRAWING_NAME = 'Drawing';

/** Stitch codes in a stitches object's `data` (legacy importStitchFile). */
export const STITCH_CODES = { stitch: 0, jump: 1, trim: 2, color: 3 } as const;

/**
 * An embroidery file added to the design as it is (legacy importStitchFile). `data` is flat
 * `[x, y, code, ...]` triples in 0.1 mm centred on the file's stitch bounds, codes from
 * `STITCH_CODES`; a code 3 starts the next of `colors`.
 */
export interface StitchesObject extends ObjectBase {
  type: 'stitches';
  name?: string;
  /** x, y, code triples in 0.1 mm. Never edited in place: copies of a doc share it. */
  data: readonly number[];
  colors: RGB[];
  /** The stitch bounds in mm at scale 1 (at least 1). */
  baseW: number;
  baseH: number;
  scale: number;
}

export type DesignObject = TextObject | ShapeObject | BitmapObject | StitchesObject;
export type ObjectType = DesignObject['type'];
export const OBJECT_TYPES: readonly ObjectType[] = ['text', 'shape', 'bitmap', 'stitches'];

export interface DesignDoc {
  app: typeof DESIGN_APP;
  v: typeof DESIGN_VERSION;
  name: string;
  hoop: HoopId;
  fabric: FabricId;
  /** In stitch order, bottom first (legacy draw order). */
  objects: DesignObject[];
}

export const isText = (o: { type: string }): o is TextObject => o.type === 'text';
export const isShape = (o: { type: string }): o is ShapeObject => o.type === 'shape';
export const isBitmap = (o: { type: string }): o is BitmapObject => o.type === 'bitmap';
export const isStitches = (o: { type: string }): o is StitchesObject => o.type === 'stitches';
