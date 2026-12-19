// Ported from legacy/Embroidery-Maker.html #wiz markup (L289-318), openWizard, wShow, wLoadFile and the drop, paste and stitch-file handlers (the original MVP, GPL-3.0-or-later)
// The picture wizard (R7): a modal driven by `state/wizard.ts`. Steps 1 (choose a photo) and 2
// (cut it out), 3 (pick colours) and 4 (trace into shapes and letters) are here.
import { useEffect, useRef, useState } from 'react';
import { closeWizard, setStep, setWizardSource, useWizard, wizardSession } from '../state/wizard';
import { strings } from '../strings';
import { loadPicture, type LoadError } from './load';
import { StepColors } from './StepColors';
import { StepCut } from './StepCut';
import { StepTrace } from './StepTrace';

const OPEN_FILE = 'openFile';

export default function PictureWizard() {
  const mode = useWizard((s) => s.mode);
  const step = useWizard((s) => s.step);
  const pending = useWizard((s) => s.pending);
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  const [over, setOver] = useState(false);

  const load = (file: File) => {
    const opened = wizardSession();
    loadPicture(file).then(
      ({ rgb, w, h }) => {
        if (wizardSession() !== opened) return; // the wizard closed while it decoded
        setWizardSource({
          rgb,
          w,
          h,
          mask: new Uint8Array(w * h),
          loop: null,
          whole: false,
          bg: null,
          bgMode: 'off',
          tighten: true,
          nColors: 5,
          simp: 4,
          ops: [],
        });
        setStep(2);
      },
      (e: unknown) => {
        if (wizardSession() !== opened) return;
        const why: LoadError = e === 'not-image' ? 'not-image' : 'cant-open';
        setMsg(why === 'not-image' ? strings.wizard.notImage : strings.wizard.cantOpen);
      },
    );
  };
  const takeFile = (file: File | null | undefined) => {
    setMsg('');
    if (file) load(file);
  };

  // A photo dropped or pasted on the editor opens the wizard with it waiting.
  useEffect(() => {
    if (!pending || step !== 1) return;
    useWizard.setState({ pending: null });
    load(pending);
  }, [pending, step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeWizard();
    };
    const onOver = (e: Event) => {
      e.preventDefault();
      if (useWizard.getState().step === 1) setOver(true);
    };
    const onLeave = (e: Event) => {
      e.preventDefault();
      setOver(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('dragenter', onOver);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onLeave);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('dragenter', onOver);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onLeave);
    };
  }, []);

  const title =
    mode === 'trace'
      ? strings.wizard.traceTitle
      : mode === 'edit'
        ? strings.wizard.editTitle
        : strings.wizard.title;
  const showStep4 = mode === 'trace' || step === 4;

  return (
    <div className="modal" id="wiz">
      <div className="mcard">
        <div className="mhead">
          <h2 id="wTitle">{title}</h2>
          <ol className="progress" id="wProg">
            {strings.wizard.progress.map((label, i) =>
              i === 3 && !showStep4 ? null : (
                <li
                  key={label}
                  id={i === 3 ? 'wProg4' : undefined}
                  className={i + 1 === step ? 'on' : i + 1 < step ? 'done' : ''}
                >
                  {label}
                </li>
              ),
            )}
          </ol>
          <button
            type="button"
            className="x"
            data-close="wiz"
            aria-label={strings.wizard.close}
            onClick={closeWizard}
          >
            ✕
          </button>
        </div>
        {step === 1 && (
          <section id="w1">
            <p className="lead">{strings.wizard.lead1}</p>
            <div className={'drop' + (over ? ' over' : '')} id="drop">
              <p className="big">{strings.wizard.drag}</p>
              <p>{strings.wizard.or}</p>
              <button
                type="button"
                className="btn primary huge"
                id="pick"
                onClick={() => fileRef.current?.click()}
              >
                {strings.wizard.choose}
              </button>
              <input
                type="file"
                id="file"
                ref={fileRef}
                accept="image/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  takeFile(f);
                }}
              />
              <div className="msg" id="msg">
                {msg}
              </div>
            </div>
            <p className="tip small" style={{ marginTop: 12 }}>
              {strings.wizard.stitchTip}{' '}
              <button
                type="button"
                className="btn plain"
                id="wStitchFile"
                style={{ padding: '4px 8px', margin: 0 }}
                onClick={() => {
                  closeWizard();
                  document.getElementById(OPEN_FILE)?.click();
                }}
              >
                {strings.wizard.stitchLink}
              </button>
            </p>
          </section>
        )}
        {step === 2 && <StepCut />}
        {step === 3 && <StepColors />}
        {step === 4 && <StepTrace />}
      </div>
    </div>
  );
}
