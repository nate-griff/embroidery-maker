// Long pixel work on the main thread, done in slices so the page can paint and take taps between
// them (#95, #110).

/** Let the page paint and take taps before the next slice of work. */
export function pause(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

/**
 * Drive a generator that stops between small pieces of work (as the engine's `analyzeSteps` does),
 * pausing whenever a slice has run for `sliceMs`, and return what it returns. Null when `live()`
 * turns false at a pause (the step was closed): the rest of the work is dropped. The result is the
 * generator's own, however it was sliced.
 */
export async function runSliced<T>(
  steps: Generator<void, T, void>,
  live: () => boolean = () => true,
  sliceMs = 12,
  wait: () => Promise<void> = pause,
  now: () => number = () => performance.now(),
): Promise<T | null> {
  let start = now();
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
    if (now() - start < sliceMs) continue;
    await wait();
    if (!live()) {
      steps.return(undefined as never);
      return null;
    }
    start = now();
  }
}
