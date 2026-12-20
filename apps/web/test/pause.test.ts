import { describe, expect, it, vi } from 'vitest';
import { runSliced } from '../src/pause';

/** Ten pieces of work, each 5 "ms" on the fake clock. */
function* work(clock: { t: number }, done: number[]): Generator<void, string, void> {
  for (let i = 0; i < 10; i++) {
    yield;
    clock.t += 5;
    done.push(i);
  }
  return 'all';
}

describe('runSliced (#110)', () => {
  it('pauses once a slice has run its time and returns what the work returns', async () => {
    const clock = { t: 0 };
    const done: number[] = [];
    const wait = vi.fn(() => Promise.resolve());
    const r = await runSliced(
      work(clock, done),
      () => true,
      12,
      wait,
      () => clock.t,
    );
    expect(r).toBe('all');
    expect(done).toHaveLength(10);
    // 50 "ms" of work in slices of at least 12: a pause about every third piece
    expect(wait.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(wait.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it('drops the rest of the work when it is no longer wanted', async () => {
    const clock = { t: 0 };
    const done: number[] = [];
    let live = true;
    const wait = vi.fn(() => {
      live = false;
      return Promise.resolve();
    });
    const r = await runSliced(
      work(clock, done),
      () => live,
      12,
      wait,
      () => clock.t,
    );
    expect(r).toBeNull();
    expect(wait).toHaveBeenCalledTimes(1);
    expect(done.length).toBeLessThan(10);
  });
});
