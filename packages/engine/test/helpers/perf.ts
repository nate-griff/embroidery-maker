// Wall-clock budgets for the performance tests. PERF_MULTIPLIER scales every budget (a slow or busy
// machine can set PERF_MULTIPLIER=3, say) without editing the tests; unset, the budgets are as
// written (#21).

/** `ms` times PERF_MULTIPLIER (default 1). Throws on a multiplier that is not a number > 0. */
export function perfBudget(ms: number): number {
  const raw = process.env.PERF_MULTIPLIER;
  if (raw === undefined || raw === '') return ms;
  const k = Number(raw);
  if (!Number.isFinite(k) || k <= 0) throw new Error(`PERF_MULTIPLIER must be > 0, got "${raw}"`);
  return ms * k;
}
