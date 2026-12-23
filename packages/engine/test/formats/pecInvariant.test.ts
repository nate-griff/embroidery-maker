import { describe, expect, it, vi } from 'vitest';
import type { StitchRecord, Thread } from '../../src/plan/types';

// Break the one-thread-per-block padding to check preparePec fails loudly (#3).
vi.mock('../../src/formats/util', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/formats/util')>()),
  paddedThreads: (_records: StitchRecord[], threads: readonly Thread[]) => [...threads],
}));

const { preparePec } = await import('../../src/formats/pec');

describe('preparePec', () => {
  it('throws when a sewn block has no thread, instead of reusing the last one', () => {
    const plan = {
      records: [
        { x: 0, y: 0, cmd: 'stitch' as const },
        { x: 10, y: 0, cmd: 'stitch' as const },
        { x: 10, y: 0, cmd: 'color' as const },
        { x: 20, y: 0, cmd: 'stitch' as const },
        { x: 20, y: 0, cmd: 'end' as const },
      ],
      threads: [{ rgb: [1, 2, 3] as [number, number, number], name: 'a' }],
    };
    expect(() => preparePec(plan)).toThrow(/2 color blocks but 1 threads/);
    expect(() =>
      preparePec({ ...plan, threads: [...plan.threads, plan.threads[0]!] }),
    ).not.toThrow();
  });
});
