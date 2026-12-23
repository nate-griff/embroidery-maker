// Ported from legacy/Embroidery-Maker.html renderPanel (the templates branch), the tplback, tpladd,
// data-tpl, data-tcat and data-tf handlers, drawTplCanvases and addTemplateObjects (the original MVP, GPL-3.0-or-later)
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ensureFonts } from '../canvas/fonts';
import { browserPath } from '../canvas/browserPath';
import type { DrawDeps } from '../canvas/draw';
import { canvasMeasurer, type TextMeasurer } from '../canvas/textLayout';
import { Palette, Rich } from '../components/controls';
import { hoopById } from '../doc/model';
import { printWindow } from '../export/print';
import { testSheetHtml } from '../export/sheets';
import { useEditor } from '../state/store';
import { openTune } from '../state/tuning';
import { strings } from '../strings';
import { buildTemplate, templateById, templatesIn } from '../templates/build';
import { TESTERS } from '../templates/testers';
import { isSmallHoop, TPL_CATS, type Template } from '../templates/helpers';
import { drawTplThumb } from '../templates/thumb';
import { applyColor } from './objectActions';

let measurer: TextMeasurer | undefined;
/** legacy fonts measure on a canvas; Sews best fonts measure on their own letters (`objBox`). */
const meas = (): TextMeasurer => (measurer ??= canvasMeasurer());
const deps = (): DrawDeps => ({ measure: meas(), path: browserPath });

const fontsOf = (list: readonly Template[]) => [...new Set(list.flatMap((t) => t.fonts))];

export function TemplatesPanel() {
  const sel = useEditor((s) => s.tplSel);
  const T = templateById(sel);
  return T ? <TemplateView T={T} /> : <TemplateList />;
}

function TemplateList() {
  const cat = useEditor((s) => s.tplCat);
  const hoop = useEditor((s) => s.doc.hoop);
  const color = useEditor((s) => s.color);
  const setCat = useEditor((s) => s.setTplCat);
  const open = useEditor((s) => s.openTemplate);
  const list = useMemo(() => templatesIn(cat), [cat]);
  // each card's canvas by template id, kept by its ref (#109: no DOM query)
  const thumbs = useRef(new Map<string, HTMLCanvasElement>());

  // Draw every card once its fonts are in (legacy drew in whatever face had loaded).
  useEffect(() => {
    let live = true;
    // #73: no thumbnails when a font fails (they would show the fallback face, letters unheld)
    void ensureFonts(fontsOf(list)).then((ok) => {
      if (!ok || !live) return;
      const hp = hoopById(hoop);
      for (const t of list) {
        const cv = thumbs.current.get(t.id);
        if (cv) drawTplThumb(cv, buildTemplate(t, {}, hp, color, meas()), deps());
      }
    });
    return () => {
      live = false;
    };
  }, [list, hoop, color]);

  return (
    <>
      <h3>{strings.tpl.title}</h3>
      <p className="tip small">{strings.tpl.tip}</p>
      <div className="cats">
        {TPL_CATS.map((k) => (
          <button key={k} className={'opt' + (cat === k ? ' on' : '')} onClick={() => setCat(k)}>
            {strings.tpl.cats[k]}
          </button>
        ))}
      </div>
      {list.length ? (
        <div className="tplgrid">
          {list.map((t) => (
            <button key={t.id} className="tplcard" onClick={() => open(t.id)}>
              <canvas
                width={220}
                height={220}
                data-thumb={t.id}
                ref={(cv) => {
                  if (cv) thumbs.current.set(t.id, cv);
                  else thumbs.current.delete(t.id);
                }}
              />
              <span>{t.name}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="tip">{strings.later.body}</p>
      )}
    </>
  );
}

function TemplateView({ T }: { T: Template }) {
  const vals = useEditor((s) => s.tplVals);
  const hoop = useEditor((s) => s.doc.hoop);
  const small = isSmallHoop(hoopById(hoop));
  const color = useEditor((s) => s.color);
  const open = useEditor((s) => s.openTemplate);
  const setVal = useEditor((s) => s.setTplVal);
  const preview = useRef<HTMLCanvasElement>(null);
  const [adding, setAdding] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    void ensureFonts(T.fonts).then((ok) => {
      if (ok && live && preview.current)
        drawTplThumb(
          preview.current,
          buildTemplate(T, vals, hoopById(hoop), color, meas()),
          deps(),
        );
    });
    return () => {
      live = false;
    };
  }, [T, vals, hoop, color]);

  const add = async () => {
    setAdding(true);
    const ok = await ensureFonts(T.fonts);
    // #73: the user left this template while its fonts loaded, so the Add no longer stands
    if (!mounted.current) return;
    setAdding(false);
    const s = useEditor.getState();
    if (s.tplSel !== T.id) return;
    if (!ok) {
      s.showToast(strings.tpl.fontsFailed);
      return;
    }
    const hp = hoopById(s.doc.hoop);
    s.addObjects(buildTemplate(T, s.tplVals, hp, s.color, meas()));
    // Legacy tpladd: a test sew-out switches the fabric to its own; on a hoop under Medium it
    // says its sizes can't stay real. The warning is shown last so it is the one that stays up.
    const switched = !!T.fabric && T.fabric !== s.doc.fabric;
    if (T.fabric && switched) s.setFabric(T.fabric);
    if (T.fixed && (hp.w < 100 || hp.h < 120)) s.showToast(strings.tpl.needsBigHoop);
    else if (!switched) s.showToast(strings.tpl.added);
  };

  return (
    <>
      <button
        className="btn plain"
        style={{ padding: '4px 0', margin: '0 0 6px' }}
        onClick={() => open(null)}
      >
        {strings.tpl.back}
      </button>
      <h3>{T.name}</h3>
      <canvas id="tplPreview" className="tplprev" width={560} height={560} ref={preview} />
      {T.fields.map((f) => (
        <Fragment key={f.k}>
          <h4>{f.label}</h4>
          {f.type === 'select' ? (
            <select
              aria-label={f.label}
              value={vals[f.k] ?? f.def}
              onChange={(e) => setVal(f.k, e.target.value)}
            >
              {f.options?.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="textin"
              value={vals[f.k] ?? f.def}
              maxLength={f.max}
              autoComplete="off"
              aria-label={f.label}
              onChange={(e) => setVal(f.k, e.target.value)}
            />
          )}
          {f.bigHoopsOnly && small && <p className="tip">{strings.tpl.bigHoopsOnly}</p>}
        </Fragment>
      ))}
      {T.smallNote && small && (
        <div className="warn" style={{ marginTop: 12 }}>
          <Rich text={T.smallNote} />
        </div>
      )}
      {T.note && (
        <div className="warn" style={{ marginTop: 12 }}>
          <Rich text={T.note} />
        </div>
      )}
      {!T.fixed && (
        <>
          <h4>{strings.tpl.mainColor}</h4>
          <Palette name="main" value={color} onPick={(c, p) => applyColor('main', c, p)} />
        </>
      )}
      <button className="bigbtn solid" disabled={adding} onClick={() => void add()}>
        {strings.tpl.add}
      </button>
      {T.fabric && (
        <button
          className="bigbtn"
          data-act="checklist"
          onClick={() => {
            const spec = TESTERS.find((q) => q.id === T.id);
            if (spec) printWindow(strings.sheet.window, testSheetHtml(spec, T.name));
          }}
        >
          {strings.tpl.checklist}
        </button>
      )}
      {T.fabric && (
        <button className="bigbtn" data-act="tunetest" onClick={() => openTune('test', T.fabric!)}>
          {strings.tpl.tuneTest}
        </button>
      )}
    </>
  );
}
