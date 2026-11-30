export const ENGINE_VERSION = '0.0.0';
export type { Command, RGB, StitchPlan, StitchRecord, Thread } from './plan/types';
export {
  blockCount,
  countCommands,
  maxStitchLength,
  planBounds,
  threadLengthsMM,
} from './plan/stats';
