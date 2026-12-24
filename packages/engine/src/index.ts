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
export { maxZigzagAngleChange } from './plan/angleContinuity';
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
export {
  DEFAULT_STROKE,
  stitchStroke,
  strokeParamsFromAttributes,
  type StrokeParams,
} from './elements/stroke';
export { stitchElements, type EngineElement } from './elements/sequence';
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
export { assemblePlan, assemblePlanDetailed, type AssembleOptions } from './stitchPlan/assemble';
export { InvalidDesignError } from './errors';
export { InvalidFontError } from './errors';
export { PlanAbortedError } from './errors';
export {
  DENSITIES,
  DESIGN_APP,
  DESIGN_VERSION,
  OBJECT_TYPES,
  STITCH_CHOICES,
  STITCH_CODES,
  isBitmap,
  LEGACY_DRAWING_NAME,
  isShape,
  isStitches,
  isText,
  type BitmapObject,
  type ClearUnder,
  type Density,
  type DesignDoc,
  type DesignObject,
  type ObjectBase,
  type ObjectType,
  type ShapeObject,
  type StitchChoice,
  type StitchesObject,
  type TextObject,
} from './design/types';
export {
  CUSTOM_HOOP_MM,
  DEFAULT_HOOP,
  HOOPS,
  LEGACY_HOOP_IDS,
  customHoopId,
  hoopById,
  isHoopId,
  parseHoopSize,
  type CustomHoopId,
  type Hoop,
  type HoopId,
} from './design/hoops';
export {
  DEFAULT_FABRIC,
  DENSITY_FACTOR,
  FABRICS,
  FABRIC_IDS,
  isFabricId,
  type FabricId,
  type FabricPreset,
} from './design/fabrics';
export {
  TUNE_LIMITS,
  applyTuningChanges,
  clampTune,
  normalizeTuning,
  tunedFabric,
  type FabricTuning,
  type TunableKey,
  type TuningChange,
  type TuningSet,
} from './design/tuning';
export {
  EDGE_RUN_MIN_AREA_MM2,
  FILL_MAX_STITCH_MM,
  FILL_ROW_SPACING_BASE_MM,
  FILL_UNDERLAY_INSET_MM,
  FILL_UNDERLAY_MIN_AREA_MM2,
  FILL_UNDERLAY_STITCH_MM,
  RUNNING_STITCH_MM,
  SATIN_SPACING_BASE_MM,
  SATIN_UNDERLAY_WIDTHS_MM,
  fillParamsFor,
  runningParamsFor,
  satinParamsFor,
  satinUnderlayFor,
} from './design/fabric-map';
export { decodeLabels, encodeLabels, rleLength } from './design/rle';
export { DEFAULT_DESIGN_NAME, MAX_BITMAP_PIXELS, type ImportNote } from './design/validate';
export { MIGRATIONS, fileVersion, migrateDesign, type DesignImport } from './design/migrate';
export { importLegacyV1 } from './design/legacy';
export { emptyDesign, readDesignFile, writeDesignFile } from './design/file';
export {
  DENSE_LIMIT,
  HOOP_SLACK_MM,
  LETTER_HEIGHT_RATIO,
  MIN_STITCH_UNITS,
  TIE_GUARD,
  checkPlanSafety,
  cleanTinyStitches,
  findDenseSpots,
  findOutsideHoop,
  findSmallText,
  findThinText,
  type DenseSpot,
  type SafetyOptions,
  type SafetyResult,
  type SafetyWarning,
} from './safety/checks';
export {
  densityDifference,
  densityMap,
  densityPeakPerMM2,
  type DensityCell,
  type DensityMap,
} from './safety/density';
export {
  INKSTITCH_SVG_VERSION,
  exportInkstitchSvg,
  toInkstitchSvg,
  type ExportNote,
  type InkstitchExport,
  type InkstitchExportOptions,
} from './export/inkstitchSvg';
export {
  elementsToPaths,
  fillAttributes,
  satinAttributes,
  strokeAttributes,
  type SvgSink,
} from './export/elementsSvg';
export { designSvgFrom, planDesignSvg } from './export/designSvg';
export { SubpathBuilder, type PathSink } from './export/pathBuilder';
export { defaultShapeOutline, shapeFillRule, type ShapeOutline } from './export/shapeOutline';
export {
  FONT_BUNDLE_VERSION,
  PERSONAL_USE_TAG,
  type BundleElement,
  type BundleGlyph,
  type BundleVariant,
  type Catalog,
  type CatalogEntry,
  type FontGroup,
  type FontMeta,
  type GlyphsFile,
} from './lettering/bundle';
export {
  loadFont,
  parseCatalog,
  type LoadedFont,
  type LoadedGlyph,
  type LoadedVariant,
} from './lettering/font';
export {
  layoutText,
  type LayoutOptions,
  type PlacedGlyph,
  type TextAlign,
  type TextLayout,
  type TextLine,
} from './lettering/layout';
export {
  renderText,
  type RenderOptions,
  type RenderedText,
  type TextPathOptions,
  type TextWarning,
} from './lettering/render';
export {
  LEGACY_FONT_CATS,
  LEGACY_FONTS,
  legacyFont,
  type LegacyFontCat,
  type LegacyFontEntry,
  type LegacyFontMetrics,
} from './legacyfonts/catalog';
export { loadLegacyFont, type LegacyFont, type LegacyRunGlyph } from './legacyfonts/glyphSource';
// legacyStrokeMinSizeMM, minStrokeMM and BEST_LARGE_MIN_SIZE_MM stay internal (#60): the safety
// checks use them, and the app only needs the minimum size and the best-large hint.
export { legacyBestLarge, legacyMinSizeMM } from './legacyfonts/minSize';
// lettering/layout already exports Glyph-like and TextLayout names, so these are renamed here.
export {
  placeText,
  type Glyph as PlacementGlyph,
  type PlacementInput,
  type PlacementMeasurer,
  type TextLayout as PlacementLayout,
} from './legacyfonts/textPlacement';
export {
  LEGACY_HAIRLINE_RUN_SHARE,
  renderLegacyText,
  type LegacyRenderOptions,
  type LegacyRenderedText,
  type LegacyTextWarning,
} from './legacyfonts/render';
export {
  analyseOutline,
  loadOutlineLibs,
  OUTLINE_DEFAULTS,
  outlineToElements,
  planPieces,
  type Chord,
  type JunctionNode,
  type Limb,
  type LimbEnd,
  type OutlineDiagnostic,
  type OutlineMode,
  type OutlineParams,
  type OutlineResult,
  type OutlineStats,
  type OutlineToStitchOptions,
  type Piece,
  type Skeleton,
  type SkeletonPart,
} from './outline';
export { assembleDesign, notPlannedReason, planDesign, planObjects } from './designPlan/plan';
export { PLAN_CACHE_MAX, PlanCache } from './designPlan/cache';
export { elementsPreview, type PreviewPart } from './designPlan/preview';
export { inkstitchTextLetters, SHADOW_DX, SHADOW_DY, usesFontColors } from './designPlan/text';
export { PEN_COLORS, nearestPenColor } from './design/palette';
export {
  colorSortKey,
  fontColors,
  loadedFontColors,
  MIN_COLOR_GLYPHS,
  SAME_THREAD_DELTA_E,
  type FontColors,
  type LoadedFontColors,
} from './lettering/fontColors';
export { fontFamilyOf, INKSTITCH_CATALOG, INKSTITCH_FONT_IDS } from './design/fontIds';
export { stitchesGroups } from './designPlan/stitchFile';
export { estimateMinutes, planStats } from './designPlan/stats';
export type {
  FontProvider,
  NotPlannedReason,
  PlanOptions,
  PlanResult,
  PlanSignal,
  PlanStats,
  PlanWarning,
  PlannedDesignObject,
  PlannedObject,
  ShapeFillRule,
  StopKind,
} from './designPlan/types';
export {
  blur3,
  blurR,
  blurRSteps,
  components,
  dilate,
  dilateSteps,
  rgbToLab,
  runSteps,
  simplifyColors,
  simplifyColorsSteps,
  simplifyPath,
} from './picture/raster';
export {
  applyRemovals,
  backgroundMask,
  boundaryMask,
  boundaryMaskSteps,
  cropLabels,
  detectBackdrop,
  detectBackground,
  finalizePalette,
  labDist,
  labelBounds,
  polygonMask,
  tightenMask,
} from './picture/cutout';
export type { Backdrop, Box as PictureBox } from './picture/cutout';
export { KNOCK, knockMask, tracedDropped } from './picture/knock';
export {
  analyzePrepared,
  analyzeSteps,
  analyzeTrace,
  buildTraceObjects,
  CASE_PAIRS,
  glyphScores,
  GLYPH_CHARS,
  GN,
  normGlyph,
  normGlyphWith,
  prepareTrace,
  prepareTraceSteps,
  restyleTrace,
  type FontMeasure,
  type GlyphEntry,
  type GlyphScore,
  type TraceAnalysis,
  type TraceFontScore,
  type TraceOptions,
  type TracePrep,
  type TraceShape,
  type TraceWord,
} from './picture/letters';
