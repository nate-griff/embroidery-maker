// Regenerates the app icons in apps/web/public from existing app art (no new branding):
//   node apps/web/scripts/gen-icons.ts
// The icon is the hoop as the board draws it (white inside, dashed #bfae9c edge, canvas/draw.ts)
// holding the library heart (canvas/shapes.ts, the 'heart' case) in the accent colour, on the
// page background. Colours are the design tokens in src/styles/tokens.css.
// Renders with Playwright's Chromium; set CHROMIUM_PATH to use a browser outside Playwright's cache.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const pub = (f: string) => fileURLToPath(new URL(`../public/${f}`, import.meta.url));
const tokens = readFileSync(
  fileURLToPath(new URL('../src/styles/tokens.css', import.meta.url)),
  'utf8',
);
const token = (name: string) => {
  const m = tokens.match(new RegExp(`${name}:\\s*([^;]+);`));
  if (!m) throw new Error(`no ${name} in tokens.css`);
  return m[1]!.trim();
};
const BG = token('--bg');
const CARD = token('--card');
const ACCENT = token('--accent');
const HOOP_EDGE = '#bfae9c'; // canvas/draw.ts, the hoop's dashed edge

// The 'heart' case of canvas/shapes.ts, in its unit box (x -0.5..0.5, y -0.4..0.5), drawn at
// scale S around (50, CY) in a 100 x 100 icon.
const S = 48;
const CY = 47.6;
const P = (x: number, y: number) => `${+(50 + x * S).toFixed(2)},${+(CY + y * S).toFixed(2)}`;
const HEART =
  `M${P(0, 0.5)}C${P(-0.1, 0.35)} ${P(-0.5, 0.1)} ${P(-0.5, -0.15)}` +
  `C${P(-0.5, -0.42)} ${P(-0.15, -0.55)} ${P(0, -0.3)}` +
  `C${P(0.15, -0.55)} ${P(0.5, -0.42)} ${P(0.5, -0.15)}` +
  `C${P(0.5, 0.1)} ${P(0.1, 0.35)} ${P(0, 0.5)}Z`;

const CONTENT =
  `<rect x="14" y="14" width="72" height="72" rx="12" fill="${CARD}" stroke="${HOOP_EDGE}" ` +
  `stroke-width="3" stroke-dasharray="7 5"/><path d="${HEART}" fill="${ACCENT}"/>`;

/** rounded: transparent corners (favicon and the 'any' icons). scale: the hoop and heart, about
 * the centre (maskable icons keep everything inside the 80% safe circle). */
function svg({ rounded, scale = 1 }: { rounded: boolean; scale?: number }): string {
  const bg = `<rect width="100" height="100"${rounded ? ' rx="22"' : ''} fill="${BG}"/>`;
  const body =
    scale === 1
      ? CONTENT
      : `<g transform="translate(50 50) scale(${scale}) translate(-50 -50)">${CONTENT}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${bg}${body}</svg>\n`;
}

const PNGS: { file: string; size: number; svg: string }[] = [
  { file: 'pwa-192x192.png', size: 192, svg: svg({ rounded: true }) },
  { file: 'pwa-512x512.png', size: 512, svg: svg({ rounded: true }) },
  { file: 'maskable-512x512.png', size: 512, svg: svg({ rounded: false, scale: 0.72 }) },
  // iOS rounds the corners itself and fills any transparency with black.
  { file: 'apple-touch-icon.png', size: 180, svg: svg({ rounded: false }) },
];

writeFileSync(pub('favicon.svg'), svg({ rounded: true }));
const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
try {
  for (const { file, size, svg: source } of PNGS) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${source}`,
    );
    await page.screenshot({ path: pub(file), omitBackground: true });
    await page.close();
    console.log(`wrote ${file} (${size} px)`);
  }
} finally {
  await browser.close();
}
