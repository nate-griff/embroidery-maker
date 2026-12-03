// Ported from legacy/Embroidery-Maker.html renderPanel (the templates branch), the tplback, tpladd,
// data-tpl, data-tcat and data-tf handlers, drawTplCanvases and addTemplateObjects (the original MVP, GPL-3.0-or-later)
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ensureFonts } from '../canvas/fonts';
import { browserPath } from '../canvas/Editor';
import type { DrawDeps } from '../canvas/draw';
import { canvasMeasurer, type TextMeasurer } from '../canvas/textLayout';
import { Palette } from '../components/controls';
import { hoopById } from '../doc/model';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { buildTemplate, TEMPLATES, templatesIn } from '../templates/build';
import { TPL_CATS, type Template } from '../templates/helpers';
import { drawTplThumb } from '../templates/thumb';
import { applyColor } from './objectActions';

let measurer: TextMeasurer | undefined;
/** legacy fonts measure on a canvas; Sews best fonts measure on their own letters (`objBox`). */
const meas = (): TextMeasurer => (measurer ??= canvasMeasurer());
const deps = (): DrawDeps => ({ measure: meas(), path: browserPath });

const fontsOf = (list: readonly Template[]) => [...new Set(list.flatMap((t) => t.fonts))];

export function TemplatesPanel() {
  const sel = useEditor((s) => s.tplSel);
  const T = TEMPLATES.find((t) => t.id === sel);
  return T ? <TemplateView T={T} /> : <TemplateList />;
}

function TemplateList() {
  const cat = useEditor((s) => s.tplCat);
  const hoop = useEditor((s) => s.doc.hoop);
  const color = useEditor((s) => s.color);
  const setCat = useEditor((s) => s.setTplCat);
  const open = useEditor((s) => s.openTemplate);
  const list = useMemo(() => templatesIn(cat), [cat]);
  const grid = useRef<HTMLDivElement>(null);

  // Draw every card once its fonts are in (legacy drew in whatever face had loaded).
  useEffect(() => {
    let live = true;
    void ensureFonts(fontsOf(list)).then(() => {
      if (!live || !grid.current) return;
      const hp = hoopById(hoop);
      grid.current.querySelectorAll<HTMLCanvasElement>('canvas[data-thumb]').forEach((cv) => {
        const t = list.find((q) => q.id === cv.dataset.thumb);
        if (t) drawTplThumb(cv, buildTemplate(t, {}, hp, color, meas()), deps());
      });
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
        <div className="tplgrid" ref={grid}>
          {list.map((t) => (
            <button key={t.id} className="tplcard" onClick={() => open(t.id)}>
              <canvas width={220} height={220} data-thumb={t.id} />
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
  const color = useEditor((s) => s.color);
  const open = useEditor((s) => s.openTemplate);
  const setVal = useEditor((s) => s.setTplVal);
  const preview = useRef<HTMLCanvasElement>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let live = true;
    void ensureFonts(T.fonts).then(() => {
      if (live && preview.current)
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
    setAdding(false);
    const s = useEditor.getState();
    if (!ok) {
      s.showToast(strings.tpl.fontsFailed);
      return;
    }
    s.addObjects(buildTemplate(T, s.tplVals, hoopById(s.doc.hoop), s.color, meas()));
    s.showToast(strings.tpl.added);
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
          <input
            className="textin"
            value={vals[f.k] ?? f.def}
            maxLength={f.max}
            autoComplete="off"
            aria-label={f.label}
            onChange={(e) => setVal(f.k, e.target.value)}
          />
        </Fragment>
      ))}
      <h4>{strings.tpl.mainColor}</h4>
      <Palette name="main" value={color} onPick={(c, p) => applyColor('main', c, p)} />
      <button className="bigbtn solid" disabled={adding} onClick={() => void add()}>
        {strings.tpl.add}
      </button>
    </>
  );
}
