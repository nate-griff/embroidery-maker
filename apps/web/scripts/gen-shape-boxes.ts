// Regenerates src/canvas/shapeBoxes.generated.ts from the shape library.
//   node apps/web/scripts/gen-shape-boxes.ts
// Run as plain Node (type stripping); the TS sources (and the engine's path parser) are loaded
// through Vite's SSR loader, as in packages/engine/scripts/update-goldens.ts.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const server = await createServer({
  root,
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});

try {
  const shapes = (await server.ssrLoadModule(
    '/src/canvas/shapes.ts',
  )) as typeof import('../src/canvas/shapes');
  const gen = (await server.ssrLoadModule(
    '/scripts/shapeBoxes.ts',
  )) as typeof import('./shapeBoxes');
  const text = gen.renderTable(gen.computeShapeBoxes(shapes.SH));
  const file = fileURLToPath(new URL('../src/canvas/shapeBoxes.generated.ts', import.meta.url));
  writeFileSync(file, text);
  console.log(`wrote ${Object.keys(shapes.SH).length} shape boxes to ${file}`);
} finally {
  await server.close();
}
