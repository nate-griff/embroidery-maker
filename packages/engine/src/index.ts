export const ENGINE_VERSION = '0.0.0';
export { CorruptFileError, InvalidPathError, InvalidPlanError, TooManyColorsError } from './errors';
export type { Command, RGB, StitchPlan, StitchRecord, Thread } from './plan/types';
export {
  blockCount,
  countCommands,
  maxStitchLength,
  planBounds,
  threadLengthsMM,
} from './plan/stats';
export {
  FORMATS,
  UnsupportedFormatError,
  readEmbroidery,
  writeEmbroidery,
  type FormatId,
  type FormatInfo,
} from './formats/index';
export { loadGeometry, type Geom, type GeomHandle } from './geometry/geos';
export type { Pt } from './geometry/point';
export { parsePath, transformSubpaths, type Segment, type Subpath } from './geometry/svgPath';
export { IDENTITY, applyMatrix, multiply, parseTransform, type Matrix } from './geometry/transform';
export { flattenSubpaths } from './geometry/flatten';
export { DEFAULT_STROKE, stitchStroke, type StrokeParams } from './elements/stroke';
export { AttributeReader, isTruthyParam, pyFloat } from './elements/attributes';
export {
  firstStitchApprox,
  satinParamsFromAttributes,
  stitchSatin,
  type SatinContext,
  type SatinResult,
} from './elements/satin';
export {
  fillParamsFromAttributes,
  stitchFill,
  type FillContext,
  type FillResult,
} from './elements/fill';
export {
  CORPUS_FRAME,
  DEFAULT_FILL,
  DEFAULT_FRAME,
  type FillDiagnostic,
  type FillFrame,
  type FillParams,
} from './fill/types';
export {
  DEFAULT_SATIN,
  PX,
  SATIN_FLATTEN_TOL_MM,
  type Pair,
  type SatinDiagnostic,
  type SatinParams,
} from './satin/types';
export {
  cumulativeLengths,
  cut,
  cutMultiple,
  interpolate,
  interpolateNormalized,
  intersectionPoints,
  intersects,
  nearestPoints,
  normalizedInterpolator,
  polylineLength,
  project,
  reversePolyline,
  scaleAboutBBoxCentre,
  snapToGrid,
  substring,
  type Polyline,
} from './geometry/polyline';
export {
  DEFAULT_LOCK,
  LOCK_TYPES,
  type LockSpec,
  type LockType,
  type Stitch,
  type StitchGroup,
} from './stitchPlan/types';
export { assemblePlan, type AssembleOptions } from './stitchPlan/assemble';
