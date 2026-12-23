// Ported from legacy/Embroidery-Maker.html #w4 markup (L335-354), the wTraceBtn handler, renderTraceWords, drawTracePreview and the #wWords, #tSmooth, #tDetail and #wTraceAdd handlers (the original MVP, GPL-3.0-or-later)
// Step 4 of the picture wizard: trace the simplified picture into editable shapes, and turn the
// letters it recognises into real text in the closest matching font.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzeSteps,
  buildTraceObjects,
  LEGACY_FONTS,
  legacyFont,
  prepareTraceSteps,
  restyleTrace,
  type FontMeasure,
  type GlyphEntry,
  type TraceAnalysis,
} from '@em/engine';
import { ensureFonts, fontCSS } from '../canvas/fonts';
import { browserPath } from '../canvas/browserPath';
import type { DrawDeps } from '../canvas/draw';
import { canvasMeasurer, type TextMeasurer } from '../canvas/textLayout';
import { Rich } from '../components/controls';
import { runSliced } from '../pause';
import { hoopById } from '../doc/model';
import { useEditor } from '../state/store';
import { closeWizard, setStep, useWizard } from '../state/wizard';
import { strings } from '../strings';
import { drawTplThumb } from '../templates/thumb';
import type { DraftObject } from '../templates/helpers';
import { applyOps, computeBaseSteps } from './colors';
import { madeBase } from './StepColors';
import { buildGlyphDB, glyphsBuilt } from './glyphs';

/** What the person can change about each word found. */
interface WordEdit {
  use: boolean;
  text: string;
  font: string;
}

/** Legacy: a word is used as text at once when the match is this good. */
const TRUST = 0.8;

const roughText: TextMeasurer = { width: (t) => t.length * 60 };
let measurer: TextMeasurer | undefined;
/** A canvas measurer, or a rough one where there is no canvas (tests). */
function meas(): TextMeasurer {
  if (!measurer) {
    try {
      measurer = canvasMeasurer();
    } catch {
      measurer = roughText;
    }
  }
  return measurer;
}
const fontMeasure: FontMeasure = (font) => {
  const m = meas();
  const css = fontCSS(font);
  const b = m.bounds?.bind(m);
  return b
    ? { width: (s) => m.width(s, css), bounds: (s) => b(s, css) }
    : { width: (s) => m.width(s, css) };
};

export function StepTrace() {
  const src = useWizard((s) => s.src);
  const [busy, setBusy] = useState<string | null>(
    glyphsBuilt() ? strings.wizard.tracing : strings.wizard.tracingFirst,
  );
  const [found, setFound] = useState<TraceAnalysis | null>(null);
  /** The letter table couldn't be built (no canvas): say so, not "No letters found" (#87). */
  const [letterErr, setLetterErr] = useState(false);
  const [edits, setEdits] = useState<WordEdit[]>([]);
  const [smooth, setSmooth] = useState(false);
  const [detail, setDetail] = useState(6);
  const cv = useRef<HTMLCanvasElement>(null);

  // Trace once, after a short pause so "Tracing…" shows first (legacy 30 ms).
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      void (async () => {
        const s = useWizard.getState().src;
        if (!s) return;
        // Simplifying and region finding run in slices too, and step 3's result is reused (#126).
        const base = madeBase(s) ?? (await runSliced(computeBaseSteps(s), () => live));
        if (!base || !live) return;
        const col = applyOps(base, s);
        const prep = await runSliced(
          prepareTraceSteps(col.labels, s.w, s.h, col.palette),
          () => live,
        );
        if (!prep || !live) return;
        let db: readonly GlyphEntry[] = [];
        let failed = false;
        if (prep.hasLetters) {
          try {
            db = await buildGlyphDB((d, n) => {
              if (live) setBusy(strings.wizard.learning(Math.round((100 * d) / Math.max(1, n))));
            });
          } catch {
            db = []; // no canvas for the letter table: everything is added as shapes
            failed = true;
          }
        }
        if (!live) return;
        setLetterErr(failed);
        // Letter matching scores every letter against the whole table: in slices, so a big,
        // text-heavy photo doesn't freeze the page (#87, #110).
        const a = await runSliced(analyzeSteps(prep, db, { eps: 1.5, smooth: false }), () => live);
        if (!a || !live) return;
        setFound(a);
        setEdits(a.words.map((w) => ({ use: w.conf >= TRUST, text: w.text, font: w.font })));
        setBusy(null);
      })();
    }, 30);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [src]);

  const styled = useMemo(
    () => (found ? restyleTrace(found, { eps: 3.2 - detail * 0.28, smooth }) : null),
    [found, detail, smooth],
  );
  const objs = useMemo(() => {
    if (!styled) return [];
    const a: TraceAnalysis = {
      ...styled,
      words: styled.words.map((w, i) => ({
        ...w,
        text: edits[i]?.text ?? w.text,
        font: edits[i]?.font ?? w.font,
      })),
    };
    const use = new Set(edits.flatMap((e, i) => (e.use ? [i] : [])));
    const hp = hoopById(useEditor.getState().doc.hoop);
    return buildTraceObjects(a, src?.w ?? 1, src?.h ?? 1, hp, use, fontMeasure);
  }, [styled, edits, src]);

  // Draw the preview once the letters' fonts are in.
  useEffect(() => {
    let live = true;
    const fonts = [...new Set(objs.flatMap((o) => (o.type === 'text' ? [o.font] : [])))];
    void ensureFonts(fonts).then(() => {
      if (live && cv.current)
        drawTplThumb(cv.current, objs as DraftObject[], {
          measure: meas(),
          path: browserPath,
        } satisfies DrawDeps);
    });
    return () => {
      live = false;
    };
  }, [objs]);

  // The fonts offered for each word need their faces to show in their own style.
  useEffect(() => {
    if (found)
      void ensureFonts([...new Set(found.words.flatMap((w) => w.fonts.map((f) => f.font)))]);
  }, [found]);

  if (!src) return null;
  const setEdit = (i: number, patch: Partial<WordEdit>) =>
    setEdits((all) => all.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  const nT = objs.filter((o) => o.type === 'text').length;
  const nS = objs.length - nT;

  const add = () => {
    if (!found) return;
    const s = useEditor.getState();
    if (!objs.length) {
      s.showToast(strings.wizard.nothingToAdd);
      return;
    }
    s.addObjects(objs);
    closeWizard();
    s.showToast(strings.tpl.added);
  };

  return (
    <section id="w4">
      <p className="lead">
        <Rich text={strings.wizard.lead4} />
      </p>
      <div className="two">
        <div className="stage">
          <canvas
            id="wTraceView"
            ref={cv}
            width={700}
            height={700}
            role="img"
            aria-label={strings.wizard.traceLabel}
          />
          <div className="busy" id="busyT" hidden={busy === null}>
            {busy}
          </div>
        </div>
        <div>
          <p className="label">{strings.wizard.lettersFound}</p>
          <div id="wWords">
            {found && !found.words.length && (
              <p className="tip small" id="wNoLetters">
                {letterErr ? strings.wizard.lettersFailed : strings.wizard.noLetters}
              </p>
            )}
            {found?.words.map((w, i) => {
              const e = edits[i];
              if (!e) return null;
              return (
                <div className="wcard" key={i}>
                  <label className="check" style={{ marginTop: 0 }}>
                    <input
                      type="checkbox"
                      data-wuse={i}
                      checked={e.use}
                      onChange={(ev) => setEdit(i, { use: ev.target.checked })}
                    />{' '}
                    {strings.wizard.useText}
                  </label>
                  {w.conf < TRUST && (
                    <p className="tip small" style={{ margin: 0 }}>
                      <Rich text={strings.wizard.unsure} />
                    </p>
                  )}
                  <input
                    className="textin"
                    data-wtext={i}
                    value={e.text}
                    aria-label={strings.wizard.wordsLabel}
                    onChange={(ev) => setEdit(i, { text: ev.target.value })}
                  />
                  <div className="fontopts">
                    {w.fonts.map((f) => {
                      const k = legacyFont(f.font);
                      return (
                        <button
                          type="button"
                          key={f.font}
                          className={'opt' + (e.font === f.font ? ' on' : '')}
                          data-wfont={i}
                          data-f={f.font}
                          onClick={() => setEdit(i, { font: f.font })}
                        >
                          <span
                            style={
                              k ? { fontFamily: `'${k.fam}'`, fontWeight: k.weight } : undefined
                            }
                          >
                            {e.text.slice(0, 14)}
                          </span>
                          <small>
                            {strings.wizard.match(k?.label ?? f.font, Math.round(f.score * 100))}
                          </small>
                        </button>
                      );
                    })}
                  </div>
                  <select
                    data-wfsel={i}
                    aria-label={strings.wizard.fontLabel}
                    value={w.fonts.some((f) => f.font === e.font) ? '' : e.font}
                    onChange={(ev) => {
                      if (ev.target.value) setEdit(i, { font: ev.target.value });
                    }}
                  >
                    <option value="">{strings.wizard.anyStyle}</option>
                    {LEGACY_FONTS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
          <label className="check">
            <input
              type="checkbox"
              id="tSmooth"
              checked={smooth}
              onChange={(e) => setSmooth(e.target.checked)}
            />{' '}
            {strings.wizard.smooth}
          </label>
          <div className="control" style={{ marginTop: 10 }}>
            <label htmlFor="tDetail">{strings.wizard.detail}</label>
            <div className="range-row">
              <span>{strings.wizard.simple}</span>
              <input
                type="range"
                id="tDetail"
                min={1}
                max={10}
                value={detail}
                onChange={(e) => setDetail(+e.target.value)}
              />
              <span>{strings.wizard.exact}</span>
            </div>
          </div>
          <p className="tip small" id="tInfo">
            {found && strings.wizard.traceInfo(nS, nT, found.tooMany)}
          </p>
        </div>
      </div>
      <div className="nav">
        <button type="button" className="btn plain" data-wgo="3" onClick={() => setStep(3)}>
          {strings.wizard.back}
        </button>
        <button
          type="button"
          className="btn primary huge"
          id="wTraceAdd"
          disabled={!found}
          onClick={add}
        >
          {strings.wizard.traceAdd}
        </button>
      </div>
    </section>
  );
}
