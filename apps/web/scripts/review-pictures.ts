// Writes the review pictures and stats of the picture pipeline (Stage 9, Task 13):
//   npm run review:pictures -w @em/web -- [--in dir] [--out dir] [--colors 5] [--simp 4] [--mm 100]
// For each synthetic image (a two-colour logo disc with a ring, black block letters "HI" on white, a
// soft three-colour gradient photo, a thin-line drawing) and each *.png in --in, it runs the wizard's
// pipeline with no lasso (the whole picture, the backdrop the wizard would pick, `computeBase` and
// `applyOps`, the crop of `pictureFromWizard`), makes the picture --mm wide on the Medium hoop (woven)
// and plans it. <out>/<name>.svg shows the original, the simplified colours, the traced regions and
// the stitch preview side by side; <out>/<name>.inkstitch.svg is the Ink/Stitch export; <out>/stats.csv
// has one row per image (image, w, h, colors, regions, stitches, color_changes, ms). Default out =
// <repo>/tmp/review-pictures (gitignored); a missing or empty --in is fine. Run as plain Node (type
// stripping); the TS sources are loaded through Vite's SSR loader, as in review-fonts.ts.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { createServer } from 'vite';

function fail(msg: string): never {
  console.error(`review-pictures: ${msg}`);
  process.exit(1);
}

const argv = process.argv.slice(2);
const flags = new Map<string, string>();
for (let i = 0; i < argv.length; i += 2) {
  const k = argv[i]!;
  const v = argv[i + 1];
  if (!k.startsWith('--') || v === undefined) fail(`bad arguments near "${k}"`);
  flags.set(k.slice(2), v);
}
for (const k of flags.keys()) {
  if (!['in', 'out', 'colors', 'simp', 'mm'].includes(k)) fail(`unknown option --${k}`);
}
const num = (k: string, d: number) => {
  const v = flags.has(k) ? Number(flags.get(k)) : d;
  if (!(v > 0)) fail(`--${k} must be a positive number`);
  return v;
};
const nColors = num('colors', 5);
const simp = num('simp', 4);
const mm = num('mm', 100);

const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = resolve(flags.get('out') ?? join(root, '../../tmp/review-pictures'));
const inDir = flags.has('in') ? resolve(flags.get('in')!) : null;

interface Img {
  name: string;
  rgb: Uint8ClampedArray;
  w: number;
  h: number;
}

// ---- the synthetic set -------------------------------------------------------------------------
const SIZE = 400;
function draw(name: string, f: (x: number, y: number) => [number, number, number]): Img {
  const rgb = new Uint8ClampedArray(3 * SIZE * SIZE);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) rgb.set(f(x, y), 3 * (y * SIZE + x));
  return { name, rgb, w: SIZE, h: SIZE };
}
const WHITE: [number, number, number] = [255, 255, 255];
const inRect = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) =>
  x >= x0 && x < x1 && y >= y0 && y < y1;

function synthetic(): Img[] {
  const logo = draw('logo', (x, y) => {
    const d = Math.hypot(x - 200, y - 200);
    if (d <= 120) return [200, 30, 40];
    if (d >= 150 && d <= 170) return [30, 60, 160];
    return WHITE;
  });
  const letters = draw('letters', (x, y) => {
    const H =
      inRect(x, y, 50, 100, 90, 300) ||
      inRect(x, y, 150, 100, 190, 300) ||
      inRect(x, y, 90, 180, 150, 220);
    const I =
      inRect(x, y, 240, 100, 350, 135) ||
      inRect(x, y, 240, 265, 350, 300) ||
      inRect(x, y, 275, 135, 315, 265);
    return H || I ? [0, 0, 0] : WHITE;
  });
  const photo = draw('photo', (x, y) => {
    const t = x / (SIZE - 1);
    const s = y / (SIZE - 1);
    const a: [number, number, number] = [250, 180, 90];
    const b: [number, number, number] = [200, 70, 120];
    const c: [number, number, number] = [40, 90, 170];
    const from = t < 0.5 ? a : b;
    const to = t < 0.5 ? b : c;
    const u = t < 0.5 ? t * 2 : (t - 0.5) * 2;
    return [0, 1, 2].map((k) =>
      Math.round((from[k]! * (1 - u) + to[k]! * u) * (1 - 0.3 * s) + 255 * 0.3 * s * 0.5),
    ) as [number, number, number];
  });
  const lines = draw('lines', (x, y) => {
    const onLine =
      Math.abs(y - (60 + x * 0.5)) < 1.5 ||
      Math.abs(x - 200) < 1.5 ||
      Math.abs(Math.hypot(x - 200, y - 220) - 90) < 1.5 ||
      Math.abs(y - (320 + 20 * Math.sin(x / 20))) < 1.5;
    return onLine ? [20, 20, 20] : WHITE;
  });
  return [logo, letters, photo, lines];
}

const WORK = 800;
/** A PNG laid on white and scaled down (nearest) so its longest side is at most WORK (wizard load.ts). */
function readPng(file: string): Img {
  const png = PNG.sync.read(readFileSync(file));
  const sc = Math.min(1, WORK / Math.max(png.width, png.height));
  const w = Math.max(1, Math.round(png.width * sc));
  const h = Math.max(1, Math.round(png.height * sc));
  const rgb = new Uint8ClampedArray(3 * w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = Math.min(png.width - 1, Math.floor(x / sc));
      const sy = Math.min(png.height - 1, Math.floor(y / sc));
      const i = 4 * (sy * png.width + sx);
      const a = (png.data[i + 3] as number) / 255;
      for (let k = 0; k < 3; k++)
        rgb[3 * (y * w + x) + k] = Math.round((png.data[i + k] as number) * a + 255 * (1 - a));
    }
  return { name: basename(file).replace(/\.png$/i, ''), rgb, w, h };
}

function pngDataUri(w: number, h: number, pixel: (i: number) => [number, number, number]): string {
  const png = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) {
    const [r, g, b] = pixel(i);
    png.data[4 * i] = r;
    png.data[4 * i + 1] = g;
    png.data[4 * i + 2] = b;
    png.data[4 * i + 3] = 255;
  }
  return `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;
}

const server = await createServer({
  root,
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});

try {
  const load = <T>(p: string) => server.ssrLoadModule(p) as Promise<T>;
  const engine = await load<typeof import('@em/engine')>('@em/engine');
  const mask = await load<typeof import('../src/wizard/mask')>('/src/wizard/mask.ts');
  const colors = await load<typeof import('../src/wizard/colors')>('/src/wizard/colors.ts');
  type Src = import('../src/state/pictureSources').PictureSource;
  const traceMod = await load<typeof import('../../../packages/engine/src/picture/trace')>(
    '/@fs' + resolve(root, '../../packages/engine/src/picture/trace.ts'),
  );

  await engine.loadGeometry();
  const hoopId = 'medium' as const;
  const hoop = engine.hoopById(hoopId);
  const noFonts = {
    inkstitch: () => Promise.reject(new Error('no fonts in the picture review')),
    legacy: () => Promise.reject(new Error('no fonts in the picture review')),
  };

  const images: Img[] = synthetic();
  if (inDir && existsSync(inDir)) {
    for (const f of readdirSync(inDir)
      .filter((n) => /\.png$/i.test(n))
      .sort())
      images.push(readPng(join(inDir, f)));
  }
  mkdirSync(outDir, { recursive: true });
  const rows = ['image,w,h,colors,regions,stitches,color_changes,ms'];
  const PANEL = 320;

  for (const img of images) {
    const t0 = performance.now();
    // the wizard with no lasso: "Keep the whole picture" and the backdrop it would choose
    const src: Src = {
      rgb: img.rgb,
      w: img.w,
      h: img.h,
      mask: new Uint8Array(img.w * img.h),
      loop: null,
      whole: true,
      bg: null,
      bgMode: 'off',
      tighten: true,
      nColors,
      simp,
      ops: [],
    };
    src.mask = mask.computeMask(src);
    Object.assign(src, mask.cutBackground(src));
    const base = colors.computeBase(src);
    const colored = colors.applyOps(base, src);
    const pic = colors.pictureFromWizard(src, hoop, base);
    if (!pic) {
      console.log(`${img.name.padEnd(20)} nothing kept, skipped`);
      rows.push(`${img.name},${img.w},${img.h},0,0,0,0,0`);
      continue;
    }
    const bitmap: import('@em/engine').BitmapObject = { ...pic, id: 1, mmW: mm };
    const doc: import('@em/engine').DesignDoc = {
      app: engine.DESIGN_APP,
      v: engine.DESIGN_VERSION,
      name: img.name,
      hoop: hoopId,
      fabric: 'woven',
      objects: [bitmap],
    };
    const planned = await engine.planObjects(doc, { fonts: noFonts });
    const result = await engine.assembleDesign(doc, planned, {});
    const ink = engine.designSvgFrom(doc, planned);
    const ms = Math.round(performance.now() - t0);
    const regions = traceMod.traceBitmap(bitmap);
    const parts = engine.elementsPreview(planned.flatMap((p) => p.elements));

    // four panels: original, simplified colours (cropped to the picture), traced regions, stitches
    const view = colored.view;
    const vw = view.x2 - view.x + 1;
    const vh = view.y2 - view.y + 1;
    const mmH = (mm * bitmap.h) / bitmap.w;
    const hex = (c: readonly number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;
    const ringPath = (rings: { x: number; y: number }[][]) =>
      rings
        .map((r) => `M${r.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join('L')}Z`)
        .join('');
    // Each panel is a PANEL square; a picture is scaled to fit both its width and its height and
    // centred in it, with explicit sizes (not a nested viewBox), so a wide picture never runs into
    // the next panel whatever draws the SVG (#93).
    const fit = (w: number, h: number) => {
      const s = Math.min(PANEL / w, PANEL / h);
      return { s, dx: (PANEL - w * s) / 2, dy: (PANEL - h * s) / 2 };
    };
    const n2 = (v: number) => v.toFixed(2);
    const mmPanel = (x: number, body: string) => {
      const f = fit(mm, mmH);
      return `<g transform="translate(${n2(x + f.dx + (mm / 2) * f.s)} ${n2(f.dy + (mmH / 2) * f.s)}) scale(${f.s.toFixed(4)})"><rect x="${n2(-mm / 2)}" y="${n2(-mmH / 2)}" width="${mm}" height="${n2(mmH)}" fill="#fff"/>${body}</g>`;
    };
    const imagePanel = (x: number, w: number, h: number, href: string) => {
      const f = fit(w, h);
      return `<image x="${n2(x + f.dx)}" y="${n2(f.dy)}" width="${n2(w * f.s)}" height="${n2(h * f.s)}" preserveAspectRatio="none" href="${href}"/>`;
    };
    const regionSvg = regions
      .map(
        (r) =>
          `<path d="${ringPath(r.rings)}" fill="${hex(r.color)}" fill-rule="evenodd" stroke="#463c3c" stroke-width="0.15"/>`,
      )
      .join('');
    const stitchSvg = parts
      .map((p) =>
        p.kind === 'area'
          ? `<path d="${ringPath(p.rings)}" fill="${hex(p.rgb)}" fill-rule="${p.fillRule}"/>`
          : p.lines
              .map(
                (l) =>
                  `<path d="M${l.map((q) => `${q.x.toFixed(2)} ${q.y.toFixed(2)}`).join('L')}" fill="none" stroke="${hex(p.rgb)}" stroke-width="0.3"/>`,
              )
              .join(''),
      )
      .join('');
    const origUri = pngDataUri(img.w, img.h, (i) => [
      img.rgb[3 * i]!,
      img.rgb[3 * i + 1]!,
      img.rgb[3 * i + 2]!,
    ]);
    const simpUri = pngDataUri(vw, vh, (i) => {
      const x = view.x + (i % vw);
      const y = view.y + Math.floor(i / vw);
      const l = colored.labels[y * img.w + x]!;
      return l < 0 ? [236, 232, 227] : (colored.palette[l] as [number, number, number]);
    });
    const svg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${PANEL * 4 + 30}" height="${PANEL + 40}" viewBox="0 0 ${PANEL * 4 + 30} ${PANEL + 40}">`,
      `<rect width="100%" height="100%" fill="#f4f0ea"/>`,
      `<g transform="translate(0 30)">`,
      imagePanel(0, img.w, img.h, origUri),
      imagePanel(PANEL + 10, vw, vh, simpUri),
      mmPanel((PANEL + 10) * 2, regionSvg),
      mmPanel((PANEL + 10) * 3, stitchSvg),
      `</g>`,
      `<text x="4" y="20" font-family="sans-serif" font-size="14">${img.name}: original | ${colored.palette.length} colours | ${regions.length} regions | ${result.stats.stitches} stitches</text>`,
      `</svg>`,
    ].join('\n');
    writeFileSync(join(outDir, `${img.name}.svg`), svg);
    writeFileSync(join(outDir, `${img.name}.inkstitch.svg`), ink.svg);
    const changes = Math.max(0, result.stats.colors - 1);
    rows.push(
      `${img.name},${img.w},${img.h},${colored.palette.length},${regions.length},${result.stats.stitches},${changes},${ms}`,
    );
    console.log(
      `${img.name.padEnd(20)} ${colored.palette.length} colours  ${regions.length} regions  ${result.stats.stitches} stitches  ${ms} ms`,
    );
  }
  writeFileSync(join(outDir, 'stats.csv'), `${rows.join('\n')}\n`);
  console.log(`wrote ${images.length} SVG pairs and stats.csv to ${outDir}`);
} finally {
  await server.close();
}
