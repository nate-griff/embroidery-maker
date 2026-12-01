import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe } from 'vitest';
import type { Command, StitchPlan } from '../src/index';

const repoRoot = resolve(fileURLToPath(import.meta.url), '../../../..');
const readScript = join(repoRoot, 'tools/oracle/read_pattern.py');
const writeScript = join(repoRoot, 'tools/oracle/write_pattern.py');

export interface OracleResult {
  records: [number, number, Command][];
  threads: string[];
  counts: { stitch: number; jump: number; trim: number; color: number; end: number };
  bounds: [number, number, number, number];
}

export function oracleAvailable(): boolean {
  return Boolean(process.env.ORACLE_PYTHON);
}

export const describeOracle: typeof describe = describe.skipIf(
  !oracleAvailable(),
) as typeof describe;

/** Interpreter path: bare names (e.g. "python") come from PATH; paths are relative to the repo root. */
export function oraclePython(): string {
  const p = process.env.ORACLE_PYTHON;
  if (!p) throw new Error('ORACLE_PYTHON is not set');
  return p.includes('/') && !isAbsolute(p) ? resolve(repoRoot, p) : p;
}

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'em-oracle-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** `settings` are pyembroidery reader settings (e.g. `{ trims: true }` for JEF), passed as JSON. */
export function oracleRead(
  bytes: Uint8Array,
  ext: string,
  settings?: Record<string, unknown>,
): OracleResult {
  return withTempDir((dir) => {
    const file = join(dir, `in.${ext}`);
    writeFileSync(file, bytes);
    const out = execFileSync(
      oraclePython(),
      ['-I', readScript, file, ...(settings ? [JSON.stringify(settings)] : [])],
      {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'], // stderr goes into the error message, not the output
      },
    );
    return JSON.parse(out) as OracleResult;
  });
}

/** `settings` are pyembroidery writer settings (e.g. `{ trims: true }` for JEF), passed as JSON. */
export function oracleWrite(
  plan: StitchPlan,
  ext: string,
  settings?: Record<string, unknown>,
): Uint8Array {
  return withTempDir((dir) => {
    const planFile = join(dir, 'plan.json');
    const outFile = join(dir, `out.${ext}`);
    writeFileSync(planFile, JSON.stringify(plan));
    execFileSync(
      oraclePython(),
      ['-I', writeScript, planFile, outFile, ...(settings ? [JSON.stringify(settings)] : [])],
      // stderr is captured (not inherited) so an expected pyembroidery failure leaves the test
      // output clean; it is still in the thrown error's message.
      { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' },
    );
    return new Uint8Array(readFileSync(outFile));
  });
}
