// New in Stage 8c (spec §6.7): a typed-in hoop size for "Other / not sure".
import { useState } from 'react';
import { inch } from '../components/format';
import { CUSTOM_HOOP_MM, customHoopId } from '@em/engine';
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

/** The custom limits in inches, to one decimal as the hint shows them (1.2 and 19.7). Typed sizes
 * are checked against these, so what the hint says is what is taken (#126, from #81): 1.18 in
 * rounds to 30 mm but reads as less than the 1.2 the hint gives. */
export const CUSTOM_HOOP_IN: readonly [number, number] = [
  Math.ceil((CUSTOM_HOOP_MM[0] / 25.4) * 10) / 10,
  Math.round((CUSTOM_HOOP_MM[1] / 25.4) * 10) / 10,
];

const sizeId = (w: string, h: string) => {
  const a = parseInches(w);
  const b = parseInches(h);
  const [lo, hi] = CUSTOM_HOOP_IN;
  const ok = (n: number | null): n is number => n !== null && n >= lo && n <= hi;
  return ok(a) && ok(b) ? customHoopId(a * 25.4, b * 25.4) : null;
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
          <p className="tip small">{strings.hoopCustom.limits(...CUSTOM_HOOP_IN)}</p>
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
