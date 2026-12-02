// Ships the 76 legacy fonts as files: decodes legacy/Embroidery-Maker.html FONT_DATA to
// apps/web/public/fonts/legacy/<id>.woff2, writes packages/engine/src/legacyfonts/catalog.json and, with
// --fetch-licences, each family's licence text to apps/web/public/fonts/legacy/LICENSES/<id>.txt.
//   npm run build-legacy-fonts -w @em/engine [-- --fetch-licences]
// Re-runnable: the same inputs give an identical tree, and `metrics` and `review` already in
// catalog.json are kept. Without the flag no network is used (the committed licence files stay).
// Reads only the three literals it needs from the legacy file; the file is never evaluated.
// Local use only: the outputs are committed.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../..');
const LEGACY = join(root, 'legacy/Embroidery-Maker.html');
const OUT_FONTS = join(root, 'apps/web/public/fonts/legacy');
const OUT_LICENCES = join(OUT_FONTS, 'LICENSES');
const OUT_CATALOG = join(here, '../src/legacyfonts/catalog.json');

type Licence = 'OFL-1.1' | 'Apache-2.0';

/** The nine Apache-2.0 fonts (K§1.5, from google/fonts METADATA.pb); every other font is OFL-1.1. */
const APACHE = new Set([
  'cherry-cream-soda',
  'chewy',
  'luckiest',
  'mountains-of-christmas',
  'permanent-marker',
  'satisfy',
  'special-elite',
  'ultra',
  'yellowtail',
]);

/** The google/fonts directory is the family name lowercased with no spaces or hyphens, which is
 * the legacy id without hyphens, except where the legacy id is a nickname (K§7.1). */
const DIR_OVERRIDES: Record<string, string> = {
  luckiest: 'luckiestguy',
  slab: 'alfaslabone',
};

const args = process.argv.slice(2);
const fetchLicences = args.includes('--fetch-licences');
for (const a of args) {
  if (a !== '--fetch-licences') {
    console.error(`unknown argument ${a}`);
    process.exit(1);
  }
}

/** The text between a literal's opening line and its closing `};` or `];` line. */
function literalBody(html: string, opener: string): string {
  const start = html.indexOf(opener);
  if (start < 0) throw new Error(`legacy file has no "${opener}"`);
  const bodyStart = start + opener.length;
  const m = /\n[}\]];/.exec(html.slice(bodyStart));
  if (!m) throw new Error(`"${opener}" is not closed`);
  return html.slice(bodyStart, bodyStart + m.index);
}

const html = readFileSync(LEGACY, 'utf8');

const fontData = new Map<string, string>();
for (const m of literalBody(html, 'const FONT_DATA = {').matchAll(
  /^\s*'([a-z0-9-]+)':\s*'([A-Za-z0-9+/=]+)',?\s*$/gm,
)) {
  fontData.set(m[1]!, m[2]!);
}
const cats = [
  ...literalBody(html, 'const FONT_CATS = [').matchAll(/\[\s*'([a-z]+)',\s*"([^"]+)"\s*\]/g),
].map((m) => ({ id: m[1]!, label: m[2]! }));
interface LegacyFont {
  id: string;
  label: string;
  fam: string;
  weight: number;
  cat: string;
  thin: boolean;
}
const fonts: LegacyFont[] = [
  ...literalBody(html, 'const FONTS = {').matchAll(
    /^\s*'([a-z0-9-]+)':\s*\{\s*label:\s*"([^"]+)",\s*fam:\s*'([^']+)',\s*weight:\s*(\d+),\s*cat:\s*'([a-z]+)'(,\s*thin:\s*true)?\s*\},?\s*$/gm,
  ),
].map((m) => ({
  id: m[1]!,
  label: m[2]!,
  fam: m[3]!,
  weight: Number(m[4]),
  cat: m[5]!,
  thin: m[6] !== undefined,
}));

if (fontData.size !== 76 || fonts.length !== 76 || cats.length !== 6) {
  throw new Error(
    `parsed ${fontData.size} font files, ${fonts.length} fonts, ${cats.length} categories`,
  );
}
for (const f of fonts) {
  if (!fontData.has(f.id)) throw new Error(`no FONT_DATA for ${f.id}`);
  if (f.fam !== `EM ${f.id}`) throw new Error(`${f.id}: unexpected fam ${f.fam}`);
  if (!cats.some((c) => c.id === f.cat)) throw new Error(`${f.id}: unknown category ${f.cat}`);
}

// Keep what Task 8 and the review page have written into the committed catalog.
interface Prior {
  metrics: unknown;
  review: string;
}
const prior = new Map<string, Prior>();
if (existsSync(OUT_CATALOG)) {
  const old = JSON.parse(readFileSync(OUT_CATALOG, 'utf8')) as {
    fonts?: (Prior & { id: string })[];
  };
  for (const f of old.fonts ?? []) prior.set(f.id, { metrics: f.metrics, review: f.review });
}

mkdirSync(OUT_LICENCES, { recursive: true });
let bytes = 0;
const entries = fonts.map((f) => {
  const file = Buffer.from(fontData.get(f.id)!, 'base64');
  if (file.subarray(0, 4).toString('latin1') !== 'wOF2') throw new Error(`${f.id}: not WOFF2`);
  bytes += file.length;
  writeFileSync(join(OUT_FONTS, `${f.id}.woff2`), file);
  const licence: Licence = APACHE.has(f.id) ? 'Apache-2.0' : 'OFL-1.1';
  const p = prior.get(f.id);
  return {
    id: f.id,
    label: f.label,
    cat: f.cat,
    weight: f.weight,
    fam: f.fam,
    licence,
    legacyThin: f.thin,
    file: `fonts/legacy/${f.id}.woff2`,
    licenceFile: `fonts/legacy/LICENSES/${f.id}.txt`,
    metrics: p?.metrics ?? null,
    review: p?.review ?? 'unreviewed',
  };
});
if (bytes !== 1_787_240) throw new Error(`decoded ${bytes} bytes, expected 1787240`);

writeFileSync(OUT_CATALOG, `${JSON.stringify({ cats, fonts: entries }, null, 2)}\n`);
console.log(`wrote ${entries.length} fonts (${bytes} bytes) and the catalog`);

async function get(url: string): Promise<string | undefined> {
  const res = await fetch(url);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

if (fetchLicences) {
  const base = 'https://raw.githubusercontent.com/google/fonts/main';
  // One download per upstream directory, shared by any fonts that map to it.
  const cache = new Map<string, string>();
  for (const e of entries) {
    const dir = DIR_OVERRIDES[e.id] ?? e.id.replace(/-/g, '');
    const kind = e.licence === 'Apache-2.0' ? 'apache' : 'ofl';
    const key = `${kind}/${dir}`;
    let text = cache.get(key);
    if (text === undefined) {
      const names = kind === 'ofl' ? ['OFL.txt', 'LICENSE.txt'] : ['LICENSE.txt'];
      let main: string | undefined;
      for (const n of names) {
        main = await get(`${base}/${key}/${n}`);
        if (main !== undefined) break;
      }
      if (main === undefined) throw new Error(`${e.id}: no licence file at ${key}`);
      const notice = await get(`${base}/${key}/NOTICE`);
      text = notice === undefined ? main : `${main.trimEnd()}\n\n----- NOTICE -----\n\n${notice}`;
      cache.set(key, text.endsWith('\n') ? text : `${text}\n`);
      text = cache.get(key)!;
    }
    writeFileSync(join(OUT_LICENCES, `${e.id}.txt`), text);
  }
  console.log(`fetched ${cache.size} licence texts`);
}
