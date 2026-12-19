// Ported from legacy/Embroidery-Maker.html renderPanel (the picture branch), applyColor (the chip), panel input handlers (the original MVP, GPL-3.0-or-later)
import { useState } from 'react';
import { usedColors } from '../canvas/bitmap';
import { colorName } from '../components/colorName';
import { Acts, Palette, RotSlider, Slider, StitchPick } from '../components/controls';
import { inch, rgbCSS } from '../components/format';
import { hoopById, isBitmap, type BitmapObject } from '../doc/model';
import { getSource, hasSource } from '../state/pictureSources';
import { useEditor } from '../state/store';
import { openWizard } from '../state/wizard';
import { strings } from '../strings';
import { editObject } from './objectActions';

export function PicturePanel({ id }: { id: number }) {
  const o = useEditor((s) => s.doc.objects.find((q) => q.id === id));
  const hoopId = useEditor((s) => s.doc.hoop);
  const [chip, setChip] = useState<number | null>(null);
  if (!o || !isBitmap(o)) return null;
  const hp = hoopById(hoopId);
  const name = o.name || strings.picture.name;
  const picked = chip !== null ? o.palette[chip] : undefined;
  return (
    <>
      <h3>{name}</h3>
      {hasSource(id) && (
        <button
          type="button"
          className="bigbtn"
          data-act="editpic"
          onClick={() => openWizard('edit', id, getSource(id, o.labels))}
        >
          {strings.picture.editColors}
        </button>
      )}
      <h4>{strings.picture.colors}</h4>
      <div className="chips">
        {usedColors(o).map((i) => (
          <button
            key={i}
            className={'chip' + (chip === i ? ' on' : '')}
            data-chip={i}
            style={{ background: rgbCSS(o.palette[i]!) }}
            title={colorName(o.palette[i]!)}
            onClick={() => setChip(i)}
          />
        ))}
      </div>
      {chip !== null && picked ? (
        <>
          <p className="tip small">{strings.picture.pickTip}</p>
          <Palette
            name="chip"
            value={picked}
            onPick={(c, fromPicker) =>
              // a new palette array: the labels and the old palette are shared with every undo step
              editObject<BitmapObject>(fromPicker ? 'chip' + id : null, id, (q) => {
                q.palette = q.palette.map((p, i) => (i === chip ? c : p));
              })
            }
          />
        </>
      ) : (
        <p className="tip small">{strings.picture.chipTip(name)}</p>
      )}
      <Slider
        id="pSize"
        label={strings.picture.size}
        min={5}
        max={Math.round(Math.max(hp.w, hp.h) * 1.2)}
        step={1}
        value={Math.round(o.mmW)}
        out={strings.picture.wide(inch(o.mmW))}
        onInput={(v) => editObject<BitmapObject>('size' + id, id, (q) => (q.mmW = v))}
      />
      <StitchPick o={o} />
      <RotSlider o={o} />
      <Acts o={o} />
    </>
  );
}
