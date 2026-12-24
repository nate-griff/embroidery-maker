// Types shared by the design planner (Stage 6b): one object's plan, its context, and the
// result of planning a whole design. Original code (no upstream source).
import type { EngineElement } from '../elements/sequence';
import type { FabricPreset } from '../design/fabrics';
import type { DesignObject, ShapeObject } from '../design/types';
import type { TuningSet } from '../design/tuning';
import type { Geom } from '../geometry/geos';
import type { RGB, StitchPlan } from '../plan/types';
import type { ShapeOutline } from '../export/shapeOutline';
import type { LegacyFont } from '../legacyfonts/glyphSource';
import type { LegacyTextWarning } from '../legacyfonts/render';
import type { LoadedFont } from '../lettering/font';
import type { TextWarning } from '../lettering/render';
import type { SafetyResult, SafetyWarning } from '../safety/checks';
import type { PlanCache } from './cache';

/** What an appliqué object stops the machine for. */
export type StopKind = 'applique-placement' | 'applique-tackdown';

/**
 * How a shape's outline rings make its region: `evenodd` (a ring inside another is a hole),
 * `nonzero` (by winding number) or `union` (every ring's polygon filled, as the canvas fills a
 * `nonzero` library shape part by part).
 */
export type ShapeFillRule = 'evenodd' | 'nonzero' | 'union';

/** What planning one object needs besides the object. */
export interface ObjectContext {
  fabric: FabricPreset;
  geom: Geom;
  shapeOutline: ShapeOutline;
  /** A shape's fill rule; default `shapeFillRule` (export/shapeOutline). */
  fillRule?: (o: ShapeObject) => ShapeFillRule;
  /**
   * `PlanOptions.heartbeat`: called while a long legacy-font text stitches (#97) and between the
   * pieces and fill steps of an outline (#148).
   */
  heartbeat?: () => void;
}

/** One object's elements in stitch order (hoop mm) with its appliqué stops and warnings. */
export interface PlannedObject {
  objectId: number;
  elements: EngineElement[];
  stops: { kind: StopKind; afterElement: number }[];
  warnings: PlanWarning[];
}

/** A PlannedObject with the design object it plans, as `planObjects` gives them. */
export interface PlannedDesignObject extends PlannedObject {
  object: DesignObject;
}

/** Where the planner gets fonts; an id that cannot load rejects. */
export interface FontProvider {
  /** From `loadFont(meta, glyphs)`. */
  inkstitch(id: string): Promise<LoadedFont>;
  /** From `loadLegacyFont(id, bytes)`. */
  legacy(id: string): Promise<LegacyFont>;
}

export interface TextContext extends ObjectContext {
  fonts: FontProvider;
}

/** The part of the platform's AbortSignal the planner reads (the engine has no DOM typings). */
export interface PlanSignal {
  readonly aborted: boolean;
}

export interface PlanOptions {
  fonts: FontProvider;
  /** Default `defaultShapeOutline`. */
  shapeOutline?: ShapeOutline;
  tuning?: TuningSet;
  signal?: PlanSignal;
  /** Default `shapeFillRule` (export/shapeOutline). */
  shapeFillRule?: (o: ShapeObject) => ShapeFillRule;
  /**
   * Awaited before each visible object in `planObjects` and before stitching in `assembleDesign`;
   * the signal is checked right after it, so a cancel can land between objects (8a R2).
   */
  yieldEvery?: () => Promise<void>;
  /**
   * Called, without waiting, before each letter (or script word) a legacy-font text stitches
   * (#97), between the pieces and fill steps of an outline, and in `assembleDesign` before each
   * element and between a fill's steps (#148), so a watcher can tell one long object from a hung
   * planner. It must not throw.
   */
  heartbeat?: () => void;
  /**
   * Object plans kept between calls (#67): an object planned before with the same content and
   * fabric is not planned again, only assembled. Keep one per planner; see `PlanCache`.
   */
  cache?: PlanCache;
}

/** Why an object was not planned (`object-not-planned`, see `notPlannedReason`). */
export type NotPlannedReason = 'too-complex' | 'cannot-stitch';

export type PlanWarning =
  | SafetyWarning
  | ({ objectId: number } &
      /**
       * Its planning threw an InvalidPlanError; the rest is planned. `reason` (#67):
       * `too-complex` for a work or size budget (`fill too large`, `outline too complex`, a text
       * too large), `cannot-stitch` for anything else (geometry or settings the engine refuses).
       */
      (
        | { code: 'object-not-planned'; reason: NotPlannedReason }
        | { code: 'shape-outline-unknown' }
        | { code: 'font-unavailable'; font: string }
        | LegacyTextWarning
        | TextWarning
      ));

export interface PlanStats {
  stitches: number;
  trims: number;
  jumps: number;
  colors: number;
  stops: number;
  threads: { rgb: RGB; stitches: number; lengthMM: number }[];
  boundsMM: [number, number, number, number] | null;
  /** Legacy estMinutes: max(1, round(stitches / 650 + trims × 6 / 60 + colors × 0.5)). */
  minutes: number;
  safety: SafetyResult['summary'];
}

export interface PlanResult {
  plan: StitchPlan;
  /** One flag per record of `plan`: a lock stitch (tie-in or tie-off), from `assemblePlanDetailed`. */
  ties: boolean[];
  /** One flag per record of `plan`: an imported stitch file's own stitch (R9), from the same. */
  asIs: boolean[];
  stats: PlanStats;
  warnings: PlanWarning[];
  stops: { kind: StopKind; objectId: number; afterRecord: number }[];
}
