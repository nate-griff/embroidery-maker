// Runs the legacy app's corpus suite (test/legacyfonts/corpus.test.ts) over the full matrix in parallel:
//   npm run legacy-corpus -w @em/engine
// One shard per core (os.availableParallelism(), or LEGACY_CORPUS_JOBS), each a Vitest process over
// every n-th font of the catalog, so heavy fonts spread out. LEGACY_CORPUS_FONTS=a,b and
// LEGACY_CORPUS_CONFIGS=woven-min,... narrow the run as they do the suite. Each font is planned in one
// shard only and every case is a function of its font and config alone, so a parallel run finds
// what a serial one does (invariant 8, determinism, is checked inside each shard).
//
// A watchdog reads each shard's progress file (LEGACY_CORPUS_PROGRESS, written by the suite before
// and after every case). A case running longer than LEGACY_CASE_TIMEOUT_MS (default 30 min) is a
// failure naming its font and config: the shard is stopped and started again on the cases it had
// not reached, so one hang cannot stall the run. (A Vitest timeout cannot stop a case that never
// yields; the cases are synchronous.)
//
// LEGACY_GOLDENS=write: each shard writes what it recorded to its own file, and this script merges
// them into goldens.json once every shard has passed (npm run goldens -- --yes --legacy-full).
// Shard logs, progress files and run-summary.json go to test-artifacts/legacy-corpus/.
// Exit status: 0 when every shard passed and no case timed out.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const ARTIFACTS = `${root}test-artifacts/legacy-corpus/`;
const GOLDENS_FILE = `${root}test/legacyfonts/goldens.json`;
const CATALOG = JSON.parse(readFileSync(`${root}src/legacyfonts/catalog.json`, 'utf8')) as {
  fonts: { id: string }[];
};
/** The configs in the order goldens.json lists them (as the suite's CONFIGS). */
const CONFIG_ORDER = [
  'woven-min',
  'woven-2min',
  'woven-60mm',
  'knit-2min',
  'fleece-2min',
  'towel-2min',
  'woven-60mm-qg',
  'woven-min-word',
];

const list = (v: string | undefined): string[] | undefined =>
  v
    ?.split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
const onlyFonts = list(process.env.LEGACY_CORPUS_FONTS);
const unknown = onlyFonts?.filter((id) => !CATALOG.fonts.some((f) => f.id === id)) ?? [];
if (unknown.length > 0) {
  console.error(`legacy-corpus: unknown fonts: ${unknown.join(', ')}`);
  process.exit(2);
}
const fonts = CATALOG.fonts.map((f) => f.id).filter((id) => onlyFonts?.includes(id) ?? true);
// 30 min: the slowest cases, bungee-shade at woven 2 × min (200 mm) and frijole at 2 × min
// (122.7 mm), took 11.4 and 6-8 min with three running at once on 4 cores (Dec 23, #61); a 10
// min bound would leave no room for a slower machine or more shards.
const timeoutMs = Number(process.env.LEGACY_CASE_TIMEOUT_MS ?? 1_800_000);
if (!(timeoutMs > 0)) {
  console.error(`legacy-corpus: LEGACY_CASE_TIMEOUT_MS must be a positive number of ms`);
  process.exit(2);
}
const jobs = Math.max(
  1,
  Math.min(fonts.length, Number(process.env.LEGACY_CORPUS_JOBS) || availableParallelism()),
);
const write = process.env.LEGACY_GOLDENS === 'write';

mkdirSync(ARTIFACTS, { recursive: true });

interface Shard {
  index: number;
  fonts: string[];
  /** Cases (`font config`) finished, from the progress file. */
  done: Set<string>;
  timedOut: string[];
  exitCodes: number[];
  log: string;
}

type Goldens = {
  counts: Record<string, unknown>;
  fallbacks: Record<string, Record<string, number>>;
};

const shards: Shard[] = Array.from({ length: jobs }, (_, k) => ({
  index: k + 1,
  fonts: fonts.filter((_, i) => i % jobs === k),
  done: new Set<string>(),
  timedOut: [],
  exitCodes: [],
  log: `${ARTIFACTS}shard-${k + 1}.log`,
}));

console.log(
  `legacy-corpus: ${fonts.length} fonts in ${jobs} shards, case timeout ${(timeoutMs / 60_000).toFixed(1)} min`,
);
const t0 = Date.now();
await Promise.all(shards.map(runShard));
const minutes = ((Date.now() - t0) / 60_000).toFixed(1);

// Merge: the per-font summaries are each written by the one shard that ran the font; this adds a
// run summary, and in write mode the goldens.
const failed = shards.filter((s) => s.exitCodes.some((c) => c !== 0) || s.timedOut.length > 0);
const failures = shards.flatMap((s) => failedTests(s.log));
const timeouts = shards.flatMap((s) => s.timedOut);
writeFileSync(
  `${ARTIFACTS}run-summary.json`,
  `${JSON.stringify({ fonts: fonts.length, jobs, minutes: Number(minutes), timeouts, failures }, null, 2)}\n`,
);
for (const t of timeouts) console.log(`TIMEOUT ${t}`);
for (const f of failures) console.log(`FAIL ${f}`);
console.log(
  `legacy-corpus: ${failed.length === 0 ? 'passed' : `${failed.length} of ${jobs} shards failed`} in ${minutes} min (logs: ${ARTIFACTS})`,
);

if (write) {
  if (failed.length > 0) {
    console.error('legacy-corpus: a shard failed; goldens.json left unchanged.');
  } else {
    mergeGoldens();
  }
}
process.exit(failed.length === 0 ? 0 : 1);

/** Runs a shard to the end, restarting it past any case that times out. */
async function runShard(s: Shard): Promise<void> {
  const progress = `${ARTIFACTS}.progress-${s.index}`;
  rmSync(s.log, { force: true });
  const skip = new Set<string>();
  for (;;) {
    const remaining = s.fonts.filter((f) => !isFontDone(s, f));
    if (remaining.length === 0) return;
    rmSync(progress, { force: true });
    const hung = await runOnce(s, remaining, skip, progress);
    if (hung === null) return;
    // the hung case fails; the rest of the shard runs again, past what it finished
    s.timedOut.push(hung);
    skip.add(hung);
    for (const c of s.done) skip.add(c);
    console.log(`[shard ${s.index}] TIMEOUT ${hung} after ${timeoutMs / 1000} s; restarting`);
  }
}

/** True once a font's last case finished (or was skipped); set by runOnce from the progress file. */
function isFontDone(s: Shard, font: string): boolean {
  return s.done.has(`${font} *`);
}

/** One Vitest process over `fonts`; resolves with the case that timed out, or null when it exits. */
function runOnce(
  s: Shard,
  fonts: string[],
  skip: Set<string>,
  progress: string,
): Promise<string | null> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      LEGACY_CORPUS: 'full',
      LEGACY_CORPUS_FONTS: fonts.join(','),
      LEGACY_CORPUS_PROGRESS: progress,
      LEGACY_CORPUS_SKIP: [...skip].map((c) => c.replace(' ', ':')).join(','),
      // shards share the machine, so the 20-letter timing case only logs
      ...(jobs > 1 ? { LEGACY_TIMING: 'log' } : {}),
      ...(write ? { LEGACY_GOLDENS_OUT: `${ARTIFACTS}goldens-shard-${s.index}.json` } : {}),
    };
    delete env.LEGACY_CORPUS_SHARD;
    const child = spawn(
      'npx',
      ['vitest', 'run', 'test/legacyfonts/corpus.test.ts', '--silent=false'],
      {
        cwd: root,
        env,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let buffered = '';
    const onData = (chunk: Buffer): void => {
      const text = chunk.toString();
      writeFileSync(s.log, text, { flag: 'a' });
      buffered += text;
      const lines = buffered.split('\n');
      buffered = lines.pop()!;
      for (const line of lines) {
        if (line.startsWith('[legacy-corpus]')) console.log(`[shard ${s.index}] ${line.slice(13)}`);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    let hung: string | null = null;
    const watch = setInterval(() => {
      const state = readProgress(progress, s);
      if (state.running !== null && Date.now() - state.running.since > timeoutMs) {
        hung = state.running.id;
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {
          // already gone
        }
      }
    }, 2_000);
    child.on('exit', (code) => {
      clearInterval(watch);
      readProgress(progress, s);
      if (hung === null) s.exitCodes.push(code ?? 1);
      resolve(hung);
    });
  });
}

/**
 * Reads a progress file: lines `start <font> <case> <ms>`, `done <font> <case>` and
 * `font-done <font>`. Records finished cases on the shard; returns the case running, if any.
 */
function readProgress(file: string, s: Shard): { running: { id: string; since: number } | null } {
  if (!existsSync(file)) return { running: null };
  let running: { id: string; since: number } | null = null;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const [kind, font, c, ms] = line.split(' ');
    if (kind === 'start') running = { id: `${font} ${c}`, since: Number(ms) };
    else if (kind === 'done') {
      s.done.add(`${font} ${c}`);
      running = null;
    } else if (kind === 'font-done') s.done.add(`${font} *`);
  }
  return { running };
}

/** The failed tests a shard's log names (Vitest's `FAIL` lines). */
function failedTests(log: string): string[] {
  if (!existsSync(log)) return [];
  const seen = new Set<string>();
  for (const line of readFileSync(log, 'utf8').split('\n')) {
    const m = /^\s*FAIL\s+test\/legacyfonts\/corpus\.test\.ts > (.*)$/.exec(line);
    if (m) seen.add(m[1]!.trim());
  }
  return [...seen];
}

/** Merges the shards' recorded counts and fallbacks into goldens.json, sorted as the suite sorts them. */
function mergeGoldens(): void {
  const old = JSON.parse(readFileSync(GOLDENS_FILE, 'utf8')) as Goldens;
  const counts = { ...old.counts };
  const fallbacks: Goldens['fallbacks'] = structuredClone(old.fallbacks);
  for (const s of shards) {
    const file = `${ARTIFACTS}goldens-shard-${s.index}.json`;
    if (!existsSync(file)) continue;
    const got = JSON.parse(readFileSync(file, 'utf8')) as Goldens;
    Object.assign(counts, got.counts);
    for (const [font, byConfig] of Object.entries(got.fallbacks)) {
      fallbacks[font] = { ...fallbacks[font], ...byConfig };
    }
  }
  const sorted = Object.fromEntries(
    Object.keys(fallbacks)
      .sort()
      .map((f) => [
        f,
        Object.fromEntries(
          CONFIG_ORDER.filter((c) => fallbacks[f]![c] !== undefined).map((c) => [
            c,
            fallbacks[f]![c],
          ]),
        ),
      ]),
  );
  writeFileSync(GOLDENS_FILE, `${JSON.stringify({ counts, fallbacks: sorted }, null, 2)}\n`);
  console.log(`legacy-corpus: goldens.json merged from ${jobs} shards`);
}
