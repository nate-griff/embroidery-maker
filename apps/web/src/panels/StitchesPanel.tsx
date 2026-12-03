// Ported from legacy/Embroidery-Maker.html renderPanel (the stitches branch) (the original MVP, GPL-3.0-or-later)
import { useState } from 'react';
import { STITCH_CODES } from '@em/engine';
import { Acts, Palette, RotSlider, Slider } from '../components/controls';
import { colorName } from '../components/colorName';
import { rgbCSS } from '../components/format';
import { isStitches, type StitchesObject } from '../doc/model';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { editObject } from './objectActions';

export function StitchesPanel({ id }: { id: number }) {
  const o = useEditor((s) => s.doc.objects.find((q) => q.id === id));
  const [chip, setChip] = useState<number | null>(null);
  if (!o || !isStitches(o)) return null;
  const pct = Math.round(o.scale * 100);
  let nSt = 0;
  for (let i = 2; i < o.data.length; i += 3) if (o.data[i] === STITCH_CODES.stitch) nSt++;
  const picked = chip !== null ? o.colors[chip] : undefined;
  return (
    <>
      <h3>{o.name || strings.layers.stitches}</h3>
      <p className="tip small">{strings.stitchFile.info(nSt, o.colors.length)}</p>
      <h4>{strings.stitchFile.colors}</h4>
      <div className="chips">
        {o.colors.map((c, i) => (
          <button
            key={i}
            className={'chip' + (chip === i ? ' on' : '')}
            data-chip={i}
            style={{ background: rgbCSS(c) }}
            title={colorName(c)}
            onClick={() => setChip(i)}
          />
        ))}
      </div>
      {chip !== null && picked ? (
        <>
          <p className="tip small">{strings.stitchFile.pickTip}</p>
          <Palette
            name="chip"
            value={picked}
            onPick={(c, fromPicker) =>
              editObject<StitchesObject>(fromPicker ? 'chip' + id : null, id, (q) => {
                q.colors[chip] = c;
              })
            }
          />
        </>
      ) : (
        <p className="tip small">{strings.stitchFile.chipTip}</p>
      )}
      <Slider
        id="pScale"
        label={strings.stitchFile.size}
        min={50}
        max={200}
        step={1}
        value={pct}
        out={`${pct}%`}
        onInput={(v) => editObject<StitchesObject>('scale' + id, id, (q) => (q.scale = v / 100))}
      />
      <p className="warnline" id="pScaleWarn" hidden={Math.abs(pct - 100) <= 20}>
        {strings.stitchFile.scaleWarn}
      </p>
      <RotSlider o={o} />
      <Acts o={o} />
    </>
  );
}
