// Module worker for the GEOS browser smoke test: 2000 iterations of build circle, buffer, union, dispose.
import { loadGeometry, type GeomHandle } from '@em/engine';

const ITERATIONS = 2000;
const VERTICES = 100;

async function run() {
  const start = performance.now();
  const g = await loadGeometry();
  const circle = Array.from({ length: VERTICES }, (_, i) => {
    const a = (2 * Math.PI * i) / VERTICES;
    return { x: 10 * Math.cos(a), y: 10 * Math.sin(a) };
  });
  let prev: GeomHandle | undefined;
  let ops = 0;
  for (let i = 0; i < ITERATIONS; i++) {
    const poly = g.polygon(circle);
    const grown = g.buffer(poly, 0.5);
    const next = prev === undefined ? grown : g.union(prev, grown);
    if (prev !== undefined) g.dispose(prev, grown);
    g.dispose(poly);
    prev = next;
    ops++;
  }
  if (prev !== undefined) g.dispose(prev);
  return { ok: true, version: g.version, ops, ms: performance.now() - start };
}

run().then(
  (r) => postMessage(r),
  (e: unknown) =>
    postMessage({
      ok: false,
      version: '',
      ops: 0,
      ms: 0,
      error: e instanceof Error ? e.message : String(e),
    }),
);
