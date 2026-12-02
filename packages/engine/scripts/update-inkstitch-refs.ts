// Regenerates test/corpus/<case>/inkstitch.json from each case's input.svg by running Ink/Stitch
// v3.3.0 headless through tools/inkstitch/run.sh.
//   npm run inkstitch-refs -w @em/engine -- --yes [case...]
// Refuses to run without --yes. Local use only: Ink/Stitch is never run in CI or `npm test`.
//
// CSV format actually written by Ink/Stitch v3.3.0 (pyembroidery CsvWriter, format `csv`):
//   header/metadata rows start with `"#"`, `">"` or `"@"` and are ignored;
//   thread rows:   "$","<idx>","#rrggbb","<description>","<brand>","<catalog>","<details>","<weight>"
//   stitch rows:   "*","<idx>","<TYPE>","<x>","<y>"
// TYPE is one of STITCH, JUMP, TRIM, COLOR_CHANGE, STOP, END; any other type aborts the run.
// COLOR_CHANGE is written with a suffix (`COLOR_CHANGE t1 n2`: thread and needle numbers), so only
// the first word of TYPE is used.
// x and y are floats in 0.1 mm, y down, centred on the design's bounding-box centre (not the
// hoop centre), unencoded (no 127-unit splitting). The first record is a JUMP to the start.
// inkstitch.json: { records: [[x, y, cmd], ...], threads: ["#rrggbb", ...], generator }.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (!args.includes('--yes')) {
  console.error(
    'This overwrites the committed Ink/Stitch reference files. Re-run with --yes to confirm.',
  );
  process.exit(1);
}

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const corpus = join(repo, 'packages/engine/test/corpus');
const runSh = join(repo, 'tools/inkstitch/run.sh');
const binary = process.env.INKSTITCH ?? '/opt/inkstitch/bin/inkstitch';
if (!existsSync(binary)) {
  console.error(
    `Ink/Stitch not found at ${binary}. Install v3.3.0 to /opt/inkstitch (see AGENTS.md) or set INKSTITCH.`,
  );
  process.exit(1);
}

const CMD: Record<string, string> = {
  STITCH: 'stitch',
  JUMP: 'jump',
  TRIM: 'trim',
  COLOR_CHANGE: 'color',
  STOP: 'stop',
  END: 'end',
};

type Rec = [number, number, string];

function parseCsv(text: string): { records: Rec[]; threads: string[] } {
  const records: Rec[] = [];
  const threads: string[] = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('"*"') && !line.startsWith('"$"')) continue;
    const f = line.replace(/^"|"$/g, '').split('","') as [string, string, string, string, string];
    if (f[0] === '$') {
      if (!/^#[0-9a-f]{6}$/i.test(f[2])) throw new Error(`bad thread row: ${line}`);
      threads.push(f[2].toLowerCase());
    } else {
      const cmd = CMD[f[2].split(' ')[0] ?? ''];
      const x = Number(f[3]);
      const y = Number(f[4]);
      if (!cmd || !Number.isFinite(x) || !Number.isFinite(y))
        throw new Error(`bad stitch row: ${line}`);
      records.push([x, y, cmd]);
    }
  }
  return { records, threads };
}

const wanted = args.filter((a) => !a.startsWith('--'));
// text-fonts holds the test-only lettering fonts (scripts/build-fonts.ts), not a case. A text-*
// case is a directory with a case.json; the lettering oracle that renders it is not here yet.
const all = readdirSync(corpus, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name !== 'text-fonts')
  .filter((d) => !d.name.startsWith('text-') || existsSync(join(corpus, d.name, 'case.json')))
  .map((d) => d.name)
  .sort();
for (const w of wanted) if (!all.includes(w)) throw new Error(`unknown case "${w}"`);
const cases = wanted.length > 0 ? wanted : all;
const textCases = cases.filter((c) => c.startsWith('text-'));
if (textCases.length > 0) {
  console.error(
    `text cases need the lettering oracle (render.py), not wired yet: ${textCases.join(', ')}`,
  );
  process.exit(1);
}

const tmp = mkdtempSync(join(tmpdir(), 'inkstitch-refs-'));
let failed = false;
try {
  console.log(['case', 'stitches', 'jumps', 'trims', 'colors', 'threads'].join('\t'));
  for (const c of cases) {
    const out = join(tmp, `${c}.csv`);
    const r = spawnSync(runSh, [join(corpus, c, 'input.svg'), 'csv', out], { encoding: 'utf8' });
    if (r.status !== 0) {
      console.error(`${c}: Ink/Stitch failed (exit ${r.status})\n${r.stderr}`);
      failed = true;
      continue;
    }
    const { records, threads } = parseCsv(readFileSync(out, 'utf8'));
    if (!records.some((x) => x[2] === 'stitch')) {
      console.error(`${c}: Ink/Stitch produced no stitches`);
      failed = true;
      continue;
    }
    const json = { records, threads, generator: 'Ink/Stitch v3.3.0 csv' };
    writeFileSync(join(corpus, c, 'inkstitch.json'), JSON.stringify(json) + '\n');
    const n = (cmd: string) => records.filter((x) => x[2] === cmd).length;
    console.log([c, n('stitch'), n('jump'), n('trim'), n('color'), threads.length].join('\t'));
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
if (failed) process.exit(1);
