// Ported from legacy/Embroidery-Maker.html renderPanel (the shape branch), panel input and change handlers (the original MVP, GPL-3.0-or-later)
import { useRef } from 'react';
import { Acts, Palette, RotSlider, ShapeGallery, Slider, StitchPick } from '../components/controls';
import { inch } from '../components/format';
import { shapeLabel } from '../doc/layerName';
import { hoopById, isShape, type ShapeObject } from '../doc/model';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { applyColor, editObject, setShapeCat } from './objectActions';

export function ShapePanel({ id }: { id: number }) {
  const o = useEditor((s) => s.doc.objects.find((q) => q.id === id));
  const hoopId = useEditor((s) => s.doc.hoop);
  const cat = useEditor((s) => s.shapeCat);
  const more = useRef<HTMLDetailsElement>(null);
  if (!o || !isShape(o)) return null;
  const hp = hoopById(hoopId);
  const edit = (key: string | null, fn: (q: ShapeObject) => void) =>
    editObject<ShapeObject>(key, id, fn);
  const slide = (k: 'w' | 'h') => (v: number) => edit(k + id, (q) => (q[k] = v));
  return (
    <>
      <h3>{shapeLabel(o.kind)}</h3>
      {o.kind === 'custom' && (
        <label className="check">
          <input
            type="checkbox"
            id="pSmooth"
            checked={!!o.smooth}
            onChange={(e) => edit(null, (q) => (q.smooth = e.target.checked))}
          />{' '}
          {strings.shape.smooth}
        </label>
      )}
      <details className="more" ref={more}>
        <summary>{strings.shape.change}</summary>
        <ShapeGallery
          active={o.kind}
          cat={cat}
          onCat={setShapeCat}
          onPick={(kind) => {
            edit(null, (q) => (q.kind = kind));
            // legacy redrew the panel, which closed the gallery after a pick (#28)
            if (more.current) more.current.open = false;
          }}
        />
      </details>
      <label className="check">
        <input
          type="checkbox"
          id="pFill"
          checked={!!o.filled}
          onChange={(e) =>
            edit(null, (q) => {
              q.filled = e.target.checked;
              if (!q.filled && !q.outline) q.outline = true;
            })
          }
        />{' '}
        {strings.shape.filled}
      </label>
      {o.filled && (
        <Palette name="main" value={o.color} onPick={(c, p) => applyColor('main', c, p)} />
      )}
      <label className="check">
        <input
          type="checkbox"
          id="pOutline"
          checked={!!o.outline}
          onChange={(e) =>
            edit(null, (q) => {
              q.outline = e.target.checked;
              if (!q.outline && !q.filled) q.filled = true;
            })
          }
        />{' '}
        {strings.shape.border}
      </label>
      {o.outline && (
        <>
          <div>
            <Palette
              name="outline"
              mini
              value={o.outlineColor}
              onPick={(c, p) => applyColor('outline', c, p)}
            />
          </div>
          <Slider
            id="pOutW"
            label={strings.shape.borderThickness}
            min={1}
            max={10}
            step={0.5}
            value={o.outlineW}
            out={strings.panel.mm(o.outlineW)}
            onInput={(v) => edit('outW' + id, (q) => (q.outlineW = v))}
          />
        </>
      )}
      <Slider
        id="pW"
        label={strings.shape.width}
        min={5}
        max={Math.round(hp.w * 1.2)}
        step={1}
        value={Math.round(o.w)}
        out={strings.panel.inches(inch(o.w))}
        onInput={slide('w')}
      />
      <Slider
        id="pH"
        label={strings.shape.height}
        min={5}
        max={Math.round(hp.h * 1.2)}
        step={1}
        value={Math.round(o.h)}
        out={strings.panel.inches(inch(o.h))}
        onInput={slide('h')}
      />
      <StitchPick o={o} />
      <RotSlider o={o} />
      <Acts o={o} />
    </>
  );
}
