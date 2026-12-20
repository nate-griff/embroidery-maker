// A static server for the PWA specs that behaves like GitHub Pages: files under a project path
// (/embroidery-maker/), no SPA fallback (an unknown path is a 404), and the content types Pages
// sends. Each test starts its own on a free port, so browsers and workers never share service
// worker state. `setRoot` switches to another build, which is how a test publishes a new version.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';

export const PWA_BASE = '/embroidery-maker/';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

export interface PwaServer {
  /** The app's URL, ending in the project path. */
  url: string;
  setRoot(dir: string): void;
  close(): Promise<void>;
  /** Debug: every request, with time and the root that served it. */
  log: string[];
}

export async function startPwaServer(root: string): Promise<PwaServer> {
  let current = root;
  const log: string[] = [];
  const t0 = Date.now();
  const server: Server = createServer((req, res) => {
    log.push(`${Date.now() - t0}ms ${req.url} <- ${current.slice(-2)}`);
    let path: string;
    try {
      path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (!path.startsWith(PWA_BASE)) {
      res.writeHead(404).end();
      return;
    }
    let rel = path.slice(PWA_BASE.length);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(current, rel));
    if (!file.startsWith(current + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      // Pages sends max-age=600 on everything; the browser fetches the worker script past it anyway.
      'Cache-Control': 'max-age=600',
    });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}${PWA_BASE}`,
    log,
    setRoot: (dir) => {
      log.push(`${Date.now() - t0}ms setRoot ${dir.slice(-2)}`);
      current = dir;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
