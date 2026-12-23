// Ported from legacy/Embroidery-Maker.html #w3 markup (L319-340), wRunSimplify, applyAndDraw, the #wColors, #wPalette, #autoNote, #wUndo, #wRestore handlers and wDone (the original MVP, GPL-3.0-or-later)
// Step 3 of the picture wizard: pick how many colours, remove the ones you don't want, then add
// the picture to the design (or update the one being changed).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Rich } from '../components/controls';
import { colorName } from '../components/colorName';
import { rgbCSS } from '../components/format';
import { hoopById, isBitmap, type BitmapObject } from '../doc/model';
import { editObject } from '../panels/objectActions';
import { setSource, type PictureSource } from '../state/pictureSources';
import { useEditor } from '../state/store';
import { closeWizard, setStep, setWizardSource, useWizard } from '../state/wizard';
import { strings } from '../strings';
import { runSliced } from '../pause';
import { applyOps, computeBaseSteps, pictureFromWizard, type Base, type Colored } from './colors';
import { backdropLab, darkBackdrop } from './mask';

/** Paint the kept colours, the checkers where nothing is stitched, and the shape edges (legacy applyAndDraw). */
function paint(cv: HTMLCanvasElement, src: PictureSource, c: Colored) {
  const { view: v } = c;
  const cw = v.x2 - v.x + 1;
  const ch = v.y2 - v.y + 1;
  cv.width = cw;
  cv.height = ch;
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(cw, ch);
  const d = img.data;
  const L = c.labels;
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const i = (v.y + y) * src.w + v.x + x;
      const l = L[i] as number;
      const o = 4 * (y * cw + x);
      let col: readonly number[] =
        l < 0
          ? ((x >> 3) + (y >> 3)) & 1
            ? [214, 208, 202]
            : [236, 232, 227]
          : (c.palette[l] as readonly number[]);
      const r = x < cw - 1 ? (L[i + 1] as number) : l;
      const b = y < ch - 1 ? (L[i + src.w] as number) : l;
      if (r !== l || b !== l) col = [70, 60, 60];
      d[o] = col[0] as number;
      d[o + 1] = col[1] as number;
      d[o + 2] = col[2] as number;
      d[o + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
}

/** A simplified picture and what it was made from (the photo, cut-out and step 3 settings). */
interface Made {
  key: readonly unknown[];
  base: Base;
}

const sameKey = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

// The last picture simplified, kept so going to step 4 and back (or reopening the same picture)
// doesn't simplify it again. Only the newest is kept: it holds a few photo-sized arrays.
let lastMade: Made | null = null;

/** Step 3's simplified photo for `src` as it stands, if it was made already (step 4 reuses it). */
export function madeBase(src: PictureSource): Base | null {
  const k = [src.mask, src.rgb, src.bg, src.bgMode, src.nColors, src.simp];
  return lastMade && sameKey(lastMade.key, k) ? lastMade.base : null;
}

/** The stored labels of picture `id` (the array the document and its undo copies share). */
function labelsOf(id: number): readonly number[] | undefined {
  const q = useEditor.getState().doc.objects.find((p) => p.id === id);
  return q && isBitmap(q) ? q.labels : undefined;
}

export function StepColors() {
  const src = useWizard((s) => s.src);
  const mode = useWizard((s) => s.mode);
  const editId = useWizard((s) => s.editId);
  // Simplify again whenever what it depends on changes, after a short pause (legacy 40 ms).
  const key = [src?.mask, src?.rgb, src?.bg, src?.bgMode, src?.nColors, src?.simp] as const;
  const [latest, setMade] = useState<Made | null>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  // coming back to step 3 with nothing changed reuses the last result (#86)
  const made =
    latest && sameKey(latest.key, key)
      ? latest
      : lastMade && sameKey(lastMade.key, key)
        ? lastMade
        : latest;
  const busy = !made || !sameKey(made.key, key);
  const base = made?.base ?? null;
  useEffect(() => {
    const s = useWizard.getState().src;
    if (!s) return;
    const k = [s.mask, s.rgb, s.bg, s.bgMode, s.nColors, s.simp];
    if (lastMade && sameKey(lastMade.key, k)) return;
    let live = true;
    // in slices, so a big photo doesn't freeze the page while it simplifies (#126)
    const t = setTimeout(() => {
      void runSliced(computeBaseSteps(s), () => live).then((b) => {
        if (b && live) setMade((lastMade = { key: k, base: b }));
      });
    }, 40);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, key);

  const colored = useMemo(() => (src && base ? applyOps(base, src) : null), [base, src]);
  useEffect(() => {
    if (src && colored && cv.current) paint(cv.current, src, colored);
  }, [src, colored]);

  if (!src) return null;
  const set = (patch: Partial<PictureSource>) => setWizardSource({ ...src, ...patch });
  const nm = src.bg ? colorName(src.bg) : '';

  const tap = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!colored) return;
    const r = e.currentTarget.getBoundingClientRect();
    const cw = colored.view.x2 - colored.view.x + 1;
    const ch = colored.view.y2 - colored.view.y + 1;
    const x = (e.clientX - r.left) * (r.width ? cw / r.width : 1);
    const y = (e.clientY - r.top) * (r.height ? ch / r.height : 1);
    const px = Math.floor(x) + colored.view.x;
    const py = Math.floor(y) + colored.view.y;
    if (px < 0 || py < 0 || px >= src.w || py >= src.h) return;
    if ((colored.labels[py * src.w + px] as number) < 0) return;
    set({ ops: [...src.ops, { pt: [px, py] }] });
  };

  const done = () => {
    const doc = useEditor.getState().doc;
    const o = pictureFromWizard(src, hoopById(doc.hoop), base ?? undefined);
    if (!o) return;
    const keep: PictureSource = { ...src, ops: src.ops.slice() };
    const existing =
      mode === 'edit' && editId !== null
        ? doc.objects.find((q) => q.id === editId && isBitmap(q))
        : undefined;
    if (existing && isBitmap(existing)) {
      // one undo step; the picture keeps its height and place, and its labels are replaced
      const keepH = (existing.mmW * existing.h) / existing.w;
      editObject<BitmapObject>(null, existing.id, (q) => {
        q.labels = o.labels;
        q.palette = o.palette;
        q.w = o.w;
        q.h = o.h;
        q.mmW = (keepH * o.w) / o.h;
      });
      useEditor.getState().setSel([existing.id]);
      setSource(existing.id, keep, labelsOf(existing.id));
    } else {
      const id = useEditor.getState().addObject(o);
      setSource(id, keep, labelsOf(id));
    }
    closeWizard();
  };

  const bgBtn = (label: string, to: PictureSource['bgMode'], plain = false) => (
    <button
      type="button"
      className={'btn' + (plain ? ' plain' : '')}
      data-bg={to}
      onClick={() => set({ bgMode: to })}
    >
      {label}
    </button>
  );
  const lab = backdropLab(src);
  const bgDark = lab ? darkBackdrop(lab) : false;

  return (
    <section id="w3">
      <p className="lead">
        <Rich text={strings.wizard.lead3} />
      </p>
      <div className="stage">
        <canvas
          id="wColors"
          ref={cv}
          role="img"
          aria-label={strings.wizard.colorsLabel}
          onClick={tap}
        />
        <div className="busy" id="busy3" hidden={!busy}>
          {strings.wizard.working}
        </div>
      </div>
      <div className="warn" id="autoNote" hidden={!src.bg}>
        {src.bg &&
          (src.bgMode === 'off' ? (
            <>
              {strings.wizard.bgOff(nm)}{' '}
              {bgBtn(strings.wizard.bgLeaveOut(nm), bgDark ? 'everywhere' : 'outside')}
            </>
          ) : (
            <>
              {strings.wizard.bgLeft(nm, src.bgMode === 'outside')}
              <br />
              {src.bgMode === 'outside'
                ? bgBtn(strings.wizard.bgAlsoInside(nm), 'everywhere')
                : bgBtn(strings.wizard.bgOnlyOutside, 'outside')}{' '}
              {bgBtn(strings.wizard.bgStitch, 'off', true)}
            </>
          ))}
      </div>
      <ul className="palette" id="wPalette">
        {colored?.palette.map((c, i) => (
          <li key={i}>
            <span className="dot" style={{ background: rgbCSS(c) }} />
            {colorName(c)}
            <button
              type="button"
              className="rm"
              data-rmc={i}
              title={strings.wizard.removeColor}
              aria-label={strings.wizard.removeColorOf(colorName(c))}
              onClick={() => set({ ops: [...src.ops, { rgb: [c[0], c[1], c[2]] }] })}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
      <div className="controls">
        <div className="control">
          <label htmlFor="ncolors">{strings.wizard.ncolors}</label>
          <div className="range-row">
            <span>2</span>
            <input
              type="range"
              id="ncolors"
              min={2}
              max={10}
              value={src.nColors}
              onChange={(e) => set({ nColors: +e.target.value })}
            />
            <span>10</span>
          </div>
        </div>
        <div className="control">
          <label htmlFor="simp">{strings.wizard.shapes}</label>
          <div className="range-row">
            <span>{strings.wizard.detailed}</span>
            <input
              type="range"
              id="simp"
              min={1}
              max={10}
              value={src.simp}
              onChange={(e) => set({ simp: +e.target.value })}
            />
            <span>{strings.wizard.simple}</span>
          </div>
        </div>
      </div>
      <div style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn"
          id="wUndo"
          disabled={!src.ops.length}
          onClick={() => set({ ops: src.ops.slice(0, -1) })}
        >
          {strings.wizard.undo}
        </button>
        <button
          type="button"
          className="btn plain"
          id="wRestore"
          disabled={!src.ops.length}
          onClick={() => set({ ops: [] })}
        >
          {strings.wizard.restore}
        </button>
      </div>
      <div className="nav">
        <button
          type="button"
          className="btn plain"
          data-wgo="2"
          id="wBack3"
          hidden={mode === 'edit'}
          onClick={() => setStep(2)}
        >
          {strings.wizard.back}
        </button>
        <div>
          <button
            type="button"
            className="btn"
            id="wTraceBtn"
            hidden={mode === 'edit'}
            disabled={busy || !colored?.bounds}
            onClick={() => setStep(4)}
          >
            {strings.wizard.traceBtn}
          </button>
          <button
            type="button"
            className="btn primary huge"
            id="wDone"
            hidden={mode === 'trace'}
            disabled={busy || !colored?.bounds}
            onClick={done}
          >
            {mode === 'edit' ? strings.wizard.update : strings.wizard.done}
          </button>
        </div>
      </div>
    </section>
  );
}
