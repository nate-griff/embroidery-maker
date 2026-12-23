// The review page (apps/web/review.html, dev only): Legacy fonts through algorithm 7, as the outline
// in grey, the skeleton (limbs by kind, nodes, rungs) and the stitches, with the per-glyph stats.
// `?mode=batch` shows the grid of every font. It is not linked from the app, not in the production
// build and not precached; it never writes files.
import {
  FABRICS,
  LEGACY_FONTS,
  OUTLINE_DEFAULTS,
  legacyFont,
  legacyMinSizeMM,
  loadGeometry,
  loadLegacyFont,
  loadOutlineLibs,
  type FabricId,
  type Geom,
  type LegacyFont,
  type OutlineMode,
  type OutlineParams,
} from '@em/engine';
// A deep import on purpose: the review helpers are dev-only and kept out of the engine's public
// index, so the app's bundle never carries them; this page is not in the production build (#62).
import {
  reviewGlyphs,
  reviewSvg,
  reviewWord,
  type ReviewOptions,
} from '@em/engine/src/legacyfonts/review.ts';
import { hairlineFlag, mountGrid } from './grid';

const BATCH_TEXT = 'Hen 123';
const app = document.getElementById('app')!;
const q = new URLSearchParams(location.search);

const fonts = new Map<string, Promise<LegacyFont>>();
function font(id: string): Promise<LegacyFont> {
  let f = fonts.get(id);
  if (f === undefined) {
    const entry = legacyFont(id);
    if (entry === undefined) throw new Error(`unknown font ${id}`);
    f = fetch(`${import.meta.env.BASE_URL}${entry.file}`)
      .then((r) => {
        if (!r.ok) throw new Error(`${entry.file}: HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then((b) => loadLegacyFont(id, new Uint8Array(b)));
    fonts.set(id, f);
  }
  return f;
}

let geomPromise: Promise<Geom> | undefined;
function engine(): Promise<Geom> {
  geomPromise ??= (async () => {
    await loadOutlineLibs();
    return loadGeometry();
  })();
  return geomPromise;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...kids: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

function field(label: string, input: HTMLElement): HTMLLabelElement {
  const l = document.createElement('label');
  l.append(`${label} `, input);
  return l;
}

const minSizeOf = (id: string, fabric: FabricId): number | null =>
  legacyMinSizeMM(id, FABRICS[fabric]);

async function singleView(): Promise<void> {
  const startFont = legacyFont(q.get('font') ?? '') ? q.get('font')! : 'fredoka';
  const select = el('select', { id: 'font' });
  for (const f of LEGACY_FONTS) select.append(new Option(`${f.label} (${f.id})`, f.id));
  select.value = startFont;
  const text = el('input', { id: 'text', type: 'text', value: q.get('text') ?? 'Hen 123' });
  const size = el('input', { id: 'size', type: 'number', min: '1', max: '200', step: '0.1' });
  const track = el('span', { id: 'size-track' });
  const marker = el('span', { id: 'size-marker' });
  track.append(marker);
  const sizeNote = el('span', { id: 'size-note' });
  const fabric = el('select', { id: 'fabric' });
  for (const id of Object.keys(FABRICS)) fabric.append(new Option(id, id));
  const modeBox = el('span', { id: 'mode' });
  for (const m of ['auto', 'satin', 'fill'] as const) {
    const r = el('input', { type: 'radio', name: 'mode', value: m, checked: m === 'auto' });
    modeBox.append(field(m[0]!.toUpperCase() + m.slice(1), r));
  }
  const paramsBox = el('fieldset', { id: 'params' }, el('legend', {}, 'Outline parameters'));
  const paramInputs = new Map<keyof OutlineParams, HTMLInputElement>();
  for (const key of Object.keys(OUTLINE_DEFAULTS) as (keyof OutlineParams)[]) {
    const input = el('input', {
      type: 'number',
      step: 'any',
      value: String(OUTLINE_DEFAULTS[key]),
      name: key,
    });
    paramInputs.set(key, input);
    paramsBox.append(field(key, input));
  }
  const reset = el('button', { type: 'button' }, 'Reset parameters');
  paramsBox.append(reset);

  const flagSlot = el('span', { id: 'flag' });
  const controls = el(
    'fieldset',
    {},
    el('legend', {}, 'Controls'),
    field('Font', select),
    flagSlot,
    field('Text', text),
    field('Size (mm)', size),
    track,
    sizeNote,
    field('Fabric', fabric),
    modeBox,
  );
  const view = el('div', { id: 'view' });
  const error = el('div', { id: 'error' });
  const stats = el('table', { id: 'stats' });
  app.replaceChildren(controls, paramsBox, error, view, stats);

  const mode = (): OutlineMode =>
    (modeBox.querySelector('input:checked') as HTMLInputElement | null)?.value as OutlineMode;

  /** Sets the size to the font's minimum on a font or fabric change. */
  const resetSize = (): void => {
    const min = minSizeOf(select.value, fabric.value as FabricId);
    size.value = String(min === null ? 30 : Math.ceil(min * 10) / 10);
  };
  const updateMarker = (): void => {
    const min = minSizeOf(select.value, fabric.value as FabricId);
    marker.style.left = `${min === null ? 0 : Math.min(100, (min / 200) * 100)}%`;
    const cur = Number(size.value);
    sizeNote.textContent =
      min === null
        ? ''
        : ` min ${min.toFixed(1)} mm${cur < min ? ' (below the safe minimum)' : ''}`;
    sizeNote.className = min !== null && cur < min ? 'below' : '';
  };

  let token = 0;
  async function refresh(): Promise<void> {
    const mine = ++token;
    flagSlot.replaceChildren(...[hairlineFlag(select.value, document)].filter((n) => n !== null));
    updateMarker();
    const params: Partial<OutlineParams> = {};
    for (const [k, input] of paramInputs) {
      const v = Number(input.value);
      if (input.value !== '' && v !== OUTLINE_DEFAULTS[k]) params[k] = v;
    }
    const opts: ReviewOptions = {
      sizeMM: Number(size.value),
      fabric: FABRICS[fabric.value as FabricId],
      mode: mode(),
      params,
    };
    error.textContent = '';
    view.dataset.state = 'working';
    await new Promise((r) => setTimeout(r, 0));
    try {
      const [f, geom] = await Promise.all([font(select.value), engine()]);
      if (mine !== token) return;
      const clock = () => performance.now();
      // glyph stats first: they time the stitching, which the word's render then finds cached
      const glyphs = reviewGlyphs(f, text.value, opts, geom, clock);
      const word = reviewWord(f, text.value, opts, geom, clock);
      if (mine !== token) return;
      view.innerHTML = reviewSvg(word);
      stats.replaceChildren();
      const head = stats.createTHead().insertRow();
      for (const h of [
        'glyph',
        'parts',
        'satin',
        'fill',
        'run',
        'fallbacks',
        'iou_min',
        'stitches',
        'ms',
      ]) {
        head.append(el('th', {}, h));
      }
      const body = stats.createTBody();
      for (const g of glyphs) {
        const row = body.insertRow();
        for (const v of [
          g.ch,
          g.parts,
          g.satin,
          g.fill,
          g.run,
          g.fallbacks,
          g.iouMin === null ? '' : g.iouMin.toFixed(3),
          g.stitches,
          // a glyph read from the cache took no stitching time: say so rather than 0 (#62)
          g.ms === 0 ? 'cached' : Math.round(g.ms),
        ]) {
          row.insertCell().textContent = String(v);
        }
      }
      view.dataset.state = 'done';
    } catch (e) {
      if (mine !== token) return;
      error.textContent = e instanceof Error ? e.message : String(e);
      view.dataset.state = 'error';
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 250);
  };
  select.addEventListener('change', () => {
    resetSize();
    void refresh();
  });
  fabric.addEventListener('change', () => {
    resetSize();
    void refresh();
  });
  modeBox.addEventListener('change', () => void refresh());
  for (const input of [text, size, ...paramInputs.values()]) input.addEventListener('input', soon);
  reset.addEventListener('click', () => {
    for (const [k, input] of paramInputs) input.value = String(OUTLINE_DEFAULTS[k]);
    void refresh();
  });
  const sizeParam = Number(q.get('size'));
  if (sizeParam > 0) size.value = String(sizeParam);
  else resetSize();
  await refresh();
}

function batchView(): void {
  mountGrid(app, {
    fonts: LEGACY_FONTS,
    renderSvg: async (entry) => {
      const [f, geom] = await Promise.all([font(entry.id), engine()]);
      const min = legacyMinSizeMM(entry.id, FABRICS.woven);
      const opts: ReviewOptions = {
        sizeMM: min === null ? 30 : Math.ceil(min * 10) / 10,
        fabric: FABRICS.woven,
      };
      return reviewSvg(reviewWord(f, BATCH_TEXT, opts, geom));
    },
  });
}

window.addEventListener('error', (e) => {
  const box = document.getElementById('error');
  if (box) box.textContent = e.message;
});

if (q.get('mode') === 'batch') batchView();
else void singleView();
