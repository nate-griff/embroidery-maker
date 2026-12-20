// The letter style picker. Ported from legacy/Embroidery-Maker.html #fontsModal, renderFonts and its
// click handlers (L429-L434, L3462-L3477, the original MVP, GPL-3.0-or-later); Stage 8b adds the "Sews best" group.
import { useEffect, useRef, useState } from 'react';
import { ensureFont, ensureFonts, FONTS_STAGE7 } from '../canvas/fonts';
import { fitText } from '../canvas/objects';
import { canvasMeasurer } from '../canvas/textLayout';
import { hoopById, isText } from '../doc/model';
import { PICKER_CATS, pickerSections, type PickerCat, type PickerFont } from '../fonts/catalog';
import { previewUrl } from '../fonts/preview';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { fontFamilyOf, legacyFont } from '@em/engine';

/** A legacy font's CSS face for previews (the Fredoka face for anything unknown). */
export function legacyFace(id: string): { fam: string; weight: number } {
  const e = legacyFont(id);
  return e ? { fam: e.fam, weight: e.weight } : FONTS_STAGE7.fredoka;
}

const catLabel = (c: PickerCat): string =>
  c === 'all' ? strings.fonts.cats.all : strings.fonts.cats[c];

function Item({
  f,
  on,
  busy,
  sample,
  onPick,
}: {
  f: PickerFont;
  on: boolean;
  busy: boolean;
  sample: string;
  onPick: () => void;
}) {
  const face = f.family === 'legacy' ? legacyFace(f.id) : null;
  return (
    <div className="fcell">
      <button
        type="button"
        className={'fitem' + (on ? ' on' : '')}
        data-pickfont={f.id}
        aria-busy={busy || undefined}
        onClick={onPick}
      >
        {face ? (
          <span className="fprev" style={{ fontFamily: `'${face.fam}'`, fontWeight: face.weight }}>
            {sample}
          </span>
        ) : (
          <img className="fprev" src={previewUrl(f.id)} alt={f.label} loading="lazy" />
        )}
        <span className="fname">
          {f.label}
          {f.bestLarge && strings.fonts.bestLarge}
          {busy && <span className="fspin" role="presentation" />}
          {f.personalUse && <span className="tag">{strings.fonts.personalUse}</span>}
        </span>
      </button>
      <details className="flic">
        <summary>{strings.fonts.licence(f.licence)}</summary>
        {f.personalUse && <p>{strings.fonts.personalUseNote}</p>}
      </details>
    </div>
  );
}

function Picker({ id }: { id: number }) {
  const o = useEditor((s) => s.doc.objects.find((q) => q.id === id));
  const current = o && isText(o) ? o.font : '';
  const text = o && isText(o) ? o.text : '';
  const [cat, setCat] = useState<PickerCat>(fontFamilyOf(current) === 'inkstitch' ? 'best' : 'all');
  const [busy, setBusy] = useState<string | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useEditor.getState().closeModal();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      alive.current = false;
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const sections = pickerSections(cat);

  // the legacy app's previews are set in their own faces, so load the ones on show (they never reject).
  const legacyIds = sections.flatMap((s) =>
    s.fonts.filter((f) => f.family === 'legacy').map((f) => f.id),
  );
  const legacyKey = legacyIds.join(',');
  useEffect(() => {
    for (const k of legacyKey ? legacyKey.split(',') : []) void ensureFont(k);
  }, [legacyKey]);

  const sample = text.trim().slice(0, 24) || strings.fonts.sample;

  const pick = async (fid: string) => {
    if (busy !== null) return;
    const st = useEditor.getState();
    if (fid === current) {
      st.closeModal();
      return;
    }
    setBusy(fid);
    const ok = await ensureFonts([fid]);
    if (!alive.current) return;
    setBusy(null);
    if (!ok) {
      st.showToast(strings.fonts.loadFailed);
      return;
    }
    const m = canvasMeasurer();
    useEditor.getState().change(null, (doc) => {
      const q = doc.objects.find((z) => z.id === id);
      if (q && isText(q)) {
        q.font = fid;
        fitText(q, hoopById(doc.hoop), m);
      }
    });
    useEditor.getState().closeModal();
  };

  return (
    <div
      className="modal"
      id="fontsModal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fontsTitle"
    >
      <div className="mcard">
        <div className="mhead">
          <h2 id="fontsTitle">{strings.fonts.title}</h2>
          <button
            type="button"
            className="x"
            aria-label={strings.exp.close}
            onClick={() => useEditor.getState().closeModal()}
          >
            ✕
          </button>
        </div>
        <div className="fcats" id="fcats">
          {PICKER_CATS.map((c) => (
            <button
              key={c}
              type="button"
              className={'opt' + (cat === c ? ' on' : '')}
              data-fcat={c}
              onClick={() => setCat(c)}
            >
              {catLabel(c)}
            </button>
          ))}
        </div>
        <div id="flist">
          {sections.map((s) => (
            <div key={s.id}>
              <h4 className="fhead">{s.title}</h4>
              <div className="fgrid">
                {s.fonts.map((f) => (
                  <Item
                    key={f.id}
                    f={f}
                    on={f.id === current}
                    busy={busy === f.id}
                    sample={sample}
                    onPick={() => void pick(f.id)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function FontPicker() {
  const open = useEditor((s) => s.modal === 'fonts');
  const sel = useEditor((s) => s.sel);
  const isTextSel = useEditor((s) => {
    const o = s.sel !== null ? s.doc.objects.find((q) => q.id === s.sel) : undefined;
    return !!o && isText(o);
  });
  if (!open || sel === null || !isTextSel) return null;
  // keyed, so a different text opens on its own category, not the last one shown
  return <Picker key={sel} id={sel} />;
}
