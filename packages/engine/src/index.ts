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
