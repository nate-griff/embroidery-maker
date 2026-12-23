// No two modules of src import each other, directly or round a loop (#118: state/store.ts and
// state/wizard.ts did). Type-only imports are left out: they vanish at build time.
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '../src');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.tsx?$/.test(f) && !f.endsWith('.d.ts') ? [p] : [];
  });
}

/** The src files `file` imports or re-exports for their values. */
function valueImports(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out: string[] = [];
  const re = /^(?:import|export)\s+(type\s+)?(?:[^;'"]*?\sfrom\s+)?'(\.[^']+)'/gms;
  for (const m of text.matchAll(re)) {
    if (m[1]) continue;
    const base = resolve(dirname(file), m[2]!);
    const hit = [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((p) => existsSync(p));
    if (hit) out.push(hit);
  }
  return out;
}

/** Every import loop, each as the files round it, relative to `root`. */
function cycles(files: string[], root = SRC): string[][] {
  const graph = new Map(files.map((f) => [f, valueImports(f)]));
  const found: string[][] = [];
  const state = new Map<string, 'open' | 'done'>();
  const stack: string[] = [];
  const visit = (f: string) => {
    state.set(f, 'open');
    stack.push(f);
    for (const g of graph.get(f) ?? []) {
      if (state.get(g) === 'open') found.push(stack.slice(stack.indexOf(g)));
      else if (!state.has(g)) visit(g);
    }
    stack.pop();
    state.set(f, 'done');
  };
  for (const f of files) if (!state.has(f)) visit(f);
  return found.map((c) => c.map((f) => relative(root, f)));
}

describe('src imports', () => {
  it('have no loops', () => {
    expect(cycles(sources(SRC))).toEqual([]);
  });

  it('the check finds a loop, and leaves out type-only imports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'em-imports-'));
    writeFileSync(join(dir, 'a.ts'), "import { b } from './b';\nexport const a = b;\n");
    writeFileSync(join(dir, 'b.ts'), "import { c } from './c';\nexport const b = c;\n");
    writeFileSync(join(dir, 'c.ts'), "import type { A } from './a';\nexport const c = 1;\n");
    expect(cycles(sources(dir), dir)).toEqual([]);
    writeFileSync(join(dir, 'c.ts'), "import { a } from './a';\nexport const c = a;\n");
    expect(cycles(sources(dir), dir)).toEqual([['a.ts', 'b.ts', 'c.ts']]);
  });
});
