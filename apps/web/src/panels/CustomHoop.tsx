// New in Stage 8c (spec §6.7): a typed-in hoop size for "Other / not sure".
import { useState } from 'react';
import { inch } from '../components/format';
import { customHoopId } from '@em/engine';
import { hoopById } from '../doc/model';
import { useEditor } from '../state/store';
import { strings } from '../strings';

/** Inches typed by a person: a comma counts as a decimal point; null unless a plain positive number. */
export function parseInches(s: string): number | null {
  const t = s.trim().replace(',', '.');
  // digits with at most one decimal point: Number() alone would also take "1e1" or "0x10"
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const sizeId = (w: string, h: string) => {
  const a = parseInches(w);
  const b = parseInches(h);
  return a === null || b === null ? null : customHoopId(a * 25.4, b * 25.4);
};

export function CustomHoop() {
  const hoopId = useEditor((s) => s.doc.hoop);
  const setHoop = useEditor((s) => s.setHoop);
  const hp = hoopById(hoopId);
  const [open, setOpen] = useState(false);
  const [w, setW] = useState(inch(hp.w));
  const [h, setH] = useState(inch(hp.h));
  // Follow the hoop when it changes elsewhere (undo, another button).
  const [seen, setSeen] = useState(hoopId);
  if (seen !== hoopId) {
    setSeen(hoopId);
    setW(inch(hp.w));
    setH(inch(hp.h));
  }
  const id = sizeId(w, h);
  return (
    <>
      <button
        type="button"
        className="opt hoopbtn"
        data-hoop="custom"
        aria-expanded={open}
        aria-controls="customHoop"
        onClick={() => setOpen((o) => !o)}
      >
        <b>{strings.hoopCustom.button}</b>
        <span>{strings.hoopCustom.buttonTip}</span>
      </button>
      {open && (
        <div className="customhoop" id="customHoop">
          <div className="control">
            <label htmlFor="customW">{strings.hoopCustom.width}</label>
            <input
              id="customW"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={w}
              onChange={(e) => setW(e.target.value)}
            />
          </div>
          <div className="control">
            <label htmlFor="customH">{strings.hoopCustom.height}</label>
            <input
              id="customH"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={h}
              onChange={(e) => setH(e.target.value)}
            />
          </div>
          <p className="tip small">{strings.hoopCustom.limits}</p>
          <button
            type="button"
            className="btn primary"
            id="customUse"
            disabled={id === null}
            onClick={() => id !== null && setHoop(id)}
          >
            {strings.hoopCustom.use}
          </button>
        </div>
      )}
    </>
  );
}
