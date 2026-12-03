// Not upstream (issue #56): the switch between the exact JavaScript fast paths (rowIntersect.ts
// for the grating rows, ringCut.ts for the travel's border pieces) and GEOS.

/**
 * @internal `fast` (the default) uses a fast path's answer and asks GEOS when it declines; `geos`
 * always asks GEOS; `check` asks both wherever the fast path answers and throws if they differ
 * (the differential tests).
 */
export type FastPathMode = 'fast' | 'geos' | 'check';

let mode: FastPathMode = 'fast';
const counts = { fast: 0, geos: 0 };

/** @internal Sets the mode (tests); returns the previous one. */
export function setFastPathMode(m: FastPathMode): FastPathMode {
  const prev = mode;
  mode = m;
  return prev;
}

/** @internal The current mode. */
export function fastPathMode(): FastPathMode {
  return mode;
}

/** @internal Counts a call the fast path answered (`true`) or left to GEOS. */
export function countFastPath(answered: boolean): void {
  if (answered) counts.fast++;
  else counts.geos++;
}

/** @internal Calls the fast paths answered and left to GEOS since the last call (tests). */
export function takeFastPathCounts(): { fast: number; geos: number } {
  const out = { ...counts };
  counts.fast = counts.geos = 0;
  return out;
}

/** @internal In `check` mode: throws when the fast path's answer is not GEOS's. */
export function checkSame(what: string, fast: unknown, geos: unknown, input: unknown): void {
  if (JSON.stringify(fast) !== JSON.stringify(geos)) {
    throw new Error(
      `${what}: fast path differs from GEOS: ${JSON.stringify({ input, fast, geos })}`,
    );
  }
}
