// Algorithm 7, satin from outlines (K§3): public exports. The triangulation libraries load lazily
// through `loadOutlineLibs()`.
export {
  JUNCTION_CLUSTER_RATIO,
  OUTLINE_DEFAULTS,
  OUTLINE_PRECISION_MM,
  PIECE_CONSTANTS,
  resolveOutlineParams,
  type OutlineParams,
} from './params';
export { loadOutlineLibs } from './triangulate';
export {
  analyseOutline,
  type Chord,
  type JunctionNode,
  type Limb,
  type LimbEnd,
  type Skeleton,
  type SkeletonPart,
} from './skeleton';
export { planPieces, type OutlineMode, type Piece } from './pieces';
export {
  COVERAGE_BUFFER_MM,
  OUTLINE_RUN_STITCH_MM,
  outlineToElements,
  type OutlineDiagnostic,
  type OutlineResult,
  type OutlineStats,
  type OutlineToStitchOptions,
} from './emit';
