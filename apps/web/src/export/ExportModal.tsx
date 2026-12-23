// Ported from legacy/Embroidery-Maker.html #exp modal (L358-426), drawPlan, FMT_INFO, syncFmt and
// $('saveExp').onclick (L4633-4678) (the original MVP, GPL-3.0-or-later)
// The export screen: Watch it sew, the stats, warnings and threads, and the file to save. It only
// ever shows and saves the plan of the design as it is now (the plan store's key-checked result).
import { FABRIC_IDS, isFabricId, type FormatId } from '@em/engine';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { rgbCSS } from '../components/format';
import { download, safeName } from '../doc/download';
import { hoopById } from '../doc/model';
import { fontMissing, planKey } from '../plan/key';
import { openTune, useTuning } from '../state/tuning';
import { fabricLabel } from '../tune/words';
import { ensurePlan, inkstitchSvg, retryPlan, usePlan } from '../plan/store';
import { exportNoteText, wordingContext } from '../plan/wording';
import { MACHINE_IDS, MACHINES, modelLimits, type MachineId } from '../data/machines';
import {
  chooseMachine,
  normalizeLimits,
  overLimits,
  type MachineLimits,
  readFormat,
  setLimits,
  typedLimit,
  useLimits,
  useMachine,
  writeFormat,
} from '../state/machine';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import {
  ExportError,
  FORMAT_ORDER,
  exportNotes,
  isFormatId,
  statsRows,
  threadRows,
  writer,
} from './model';
import { DEFAULT_FABRIC, SewView } from './SewView';
import { printColoring } from './coloring';
import { placementTemplate, savePicture } from './pictures';
import { printWindow } from './print';
import { planPicture, threadListHtml } from './sheets';

/** Legacy: the button reads "Saved to Downloads ✓" this long. */
const SAVED_MS = 2500;

/** Every second part bold, as strings.exp.steps writes them. */
const parts = (p: readonly string[]) =>
  p.map((s, i) => (i % 2 ? <b key={i}>{s}</b> : <Fragment key={i}>{s}</Fragment>));

/** While `hold` is true, keep `ref`'s element at least as tall as it last was, so the screen
 * doesn't jump while the stitches are worked out again (a fabric change empties the stats and the
 * thread list until the new plan is ready). */
function useHeldHeight(ref: React.RefObject<HTMLElement | null>, hold: boolean): void {
  const last = useRef(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (hold) {
      el.style.minHeight = last.current ? `${last.current}px` : '';
    } else {
      el.style.minHeight = '';
      last.current = el.offsetHeight;
    }
  });
}

type LimitKey = 'maxStitches' | 'maxColors';
const LIMIT_KEYS: readonly LimitKey[] = ['maxStitches', 'maxColors'];
const limitsDraft = (l: MachineLimits): Record<LimitKey, string> => ({
  maxStitches: String(l.maxStitches ?? ''),
  maxColors: String(l.maxColors ?? ''),
});
/** The limit a box's text stands for once stored (undefined: no limit). */
const draftLimit = (key: LimitKey, v: string): number | undefined =>
  normalizeLimits({ [key]: typedLimit(v) })[key];

export function ExportModal() {
  const open = useEditor((s) => s.modal === 'export');
  if (!open) return null;
  return <ExportScreen />;
}

function ExportScreen() {
  const doc = useEditor((s) => s.doc);
  const status = usePlan((s) => s.status);
  const storeKey = usePlan((s) => s.key);
  const storeResult = usePlan((s) => s.result);
  const tuning = useTuning((s) => s.tuning);
  const key = useMemo(() => planKey(doc, tuning), [doc, tuning]);
  // only the current design's plan: a result for any other key is never shown or saved
  const result = status === 'ready' && storeKey === key ? storeResult : null;
  const busy = status === 'working' || (status === 'ready' && storeKey !== key);
  const statsBox = useRef<HTMLDivElement>(null);
  const threadsBox = useRef<HTMLUListElement>(null);
  useHeldHeight(statsBox, busy);
  useHeldHeight(threadsBox, busy);
  const canSave = !!result && result.stats.stitches > 0;

  const [fmt, setFmt] = useState<FormatId>(readFormat);
  const machine = useMachine((s) => s.machine) ?? 'bernina';
  const [saved, setSaved] = useState(false);
  const [inkBusy, setInkBusy] = useState(false);
  const [inkNotes, setInkNotes] = useState<string[]>([]);
  const [fabricCSS, setFabricCSS] = useState<string>(DEFAULT_FABRIC);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const close = () => useEditor.getState().closeModal();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useEditor.getState().closeModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    // the file writers load now, so Save can use them at once (and keep the tap's gesture)
    writer.get().catch(() => {});
    return () => {
      if (savedTimer.current !== null) clearTimeout(savedTimer.current);
    };
  }, []);

  const stats = useMemo(() => (result ? statsRows(result, doc) : []), [result, doc]);
  const threads = useMemo(() => (result ? threadRows(result) : []), [result]);
  const limits = useLimits((s) => s.limits);
  const notes = useMemo(() => {
    if (!result) return [];
    const out = exportNotes(result, doc);
    const over = overLimits(result.stats.stitches, threads.length, limits);
    if (over.stitches) out.push(strings.limits.overStitches(...over.stitches));
    if (over.colors) out.push(strings.limits.overColors(...over.colors));
    return out;
  }, [result, doc, threads, limits]);

  // what is typed stays in the box even while it isn't a valid limit yet ("5" on the way to 5000)
  const [draft, setDraft] = useState(() => limitsDraft(limits));
  // #81: limits changed elsewhere (another export screen, a reset) refill a box whose text no
  // longer says the stored limit; a box whose text means the stored limit keeps what was typed
  const [seenLimits, setSeenLimits] = useState(limits);
  if (seenLimits !== limits) {
    setSeenLimits(limits);
    const next = { ...draft };
    for (const key of LIMIT_KEYS)
      if (draftLimit(key, draft[key]) !== limits[key]) next[key] = limitsDraft(limits)[key];
    if (LIMIT_KEYS.some((k) => next[k] !== draft[k])) setDraft(next);
  }
  const onLimit = (key: LimitKey, v: string) => {
    setDraft((d) => ({ ...d, [key]: v }));
    setLimits({ ...limits, [key]: typedLimit(v) });
  };
  // a typed value that isn't a valid limit means no limit, so say so under the box
  const badLimit = (key: LimitKey) => draft[key].trim() !== '' && limits[key] === undefined;
  const badStitches = badLimit('maxStitches');
  const badColors = badLimit('maxColors');

  const onFabric = (v: string) => {
    if (!isFabricId(v)) return;
    useEditor.getState().setFabric(v);
    ensurePlan().catch(() => {});
  };

  // #82: picking a popular model fills a limit box with what its maker states and leaves a box the
  // maker says nothing about as the user had it; the boxes stay editable
  const models = MACHINES[machine].models ?? [];
  const [modelId, setModelId] = useState('');
  const model = models.find((m) => m.id === modelId);
  const onModel = (v: string) => {
    setModelId(v);
    const m = models.find((x) => x.id === v);
    if (m) setLimits({ ...limits, ...modelLimits(m) });
  };

  const onMachine = (v: string) => {
    const id = MACHINE_IDS.find((m) => m === v);
    if (!id) return;
    chooseMachine(id);
    setFmt(readFormat());
    setModelId('');
  };

  const onFormat = (v: string) => {
    if (!isFormatId(v)) return;
    setFmt(v);
    writeFormat(v);
  };

  const onSave = () => {
    if (!result || !canSave) return;
    const w = writer.now();
    if (!w) {
      // still loading (or it failed and is tried again): save once it is here
      writer.get().then(
        () => onSave(),
        () => useEditor.getState().showToast(strings.exp.saveFailed),
      );
      return;
    }
    let file: { bytes: Uint8Array; fileName: string };
    try {
      file = w.exportFile(fmt, result, doc.name);
    } catch (e) {
      useEditor
        .getState()
        .showToast(
          e instanceof ExportError
            ? strings.exp.tooManyColors(e.count, e.limit)
            : strings.exp.saveFailed,
        );
      return;
    }
    download(
      new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }),
      file.fileName,
    );
    setSaved(true);
    if (savedTimer.current !== null) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => {
      savedTimer.current = null;
      setSaved(false);
    }, SAVED_MS);
  };

  const onPrintThreads = () => {
    if (!result || !canSave) return;
    const picture = planPicture(result.plan, hoopById(doc.hoop), fabricCSS);
    printWindow(strings.print.threadsWindow, threadListHtml(doc.name, threads, picture));
  };

  const onInk = () => {
    const name = doc.name;
    const ctx = wordingContext(doc);
    setInkBusy(true);
    inkstitchSvg().then(
      ({ svg, notes: n }) => {
        download(new Blob([svg], { type: 'image/svg+xml' }), `${safeName(name)}.svg`);
        setInkNotes([...new Set(n.map((x) => exportNoteText(x, ctx)))]);
        setInkBusy(false);
      },
      () => {
        useEditor.getState().showToast(strings.exp.ink.failed);
        setInkBusy(false);
      },
    );
  };

  let statsBody: React.ReactNode;
  if (status === 'error') {
    statsBody = (
      <div className="warn" id="expFailed">
        {strings.exp.failed}
        <br />
        <button type="button" className="btn" onClick={retryPlan}>
          {strings.exp.tryAgain}
        </button>
      </div>
    );
  } else if (busy) {
    statsBody = <ul className="stats" id="stats"></ul>;
  } else if (!result || result.stats.stitches === 0) {
    statsBody = (
      <ul className="stats" id="stats">
        <li>{strings.exp.nothingInHoop}</li>
      </ul>
    );
  } else {
    statsBody = (
      <ul className="stats" id="stats">
        {stats.map((r) => (
          <li key={r.label}>
            <b>{r.label}:</b> {r.bad ? <span className="bad">{r.value}</span> : r.value}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="modal" id="exp" role="dialog" aria-modal="true" aria-labelledby="expTitle">
      <div className="mcard">
        <div className="mhead">
          <h2 id="expTitle">{strings.exp.title}</h2>
          <button type="button" className="x" aria-label={strings.exp.close} onClick={close}>
            ✕
          </button>
        </div>
        <p className="lead">
          {strings.exp.lead(strings.machines[machine].lead)} <b>{strings.exp.leadNote}</b>
        </p>
        <div className="exp-layout">
          <div>
            <SewView
              plan={result?.plan ?? null}
              hoop={hoopById(doc.hoop)}
              busy={busy}
              fabric={fabricCSS}
              onFabric={setFabricCSS}
            />
          </div>
          <div>
            <div className="control">
              <label htmlFor="xMachine">{strings.machine.label}</label>
              <select id="xMachine" value={machine} onChange={(e) => onMachine(e.target.value)}>
                {MACHINE_IDS.map((id: MachineId) => (
                  <option key={id} value={id}>
                    {strings.machines[id].label}
                  </option>
                ))}
              </select>
            </div>
            <details className="more" id="xLimits">
              <summary>{strings.limits.summary}</summary>
              <p className="tip">{strings.limits.tip}</p>
              {models.length > 0 && (
                <div className="control">
                  <label htmlFor="xModel">{strings.limits.model}</label>
                  <select id="xModel" value={modelId} onChange={(e) => onModel(e.target.value)}>
                    <option value="">{strings.limits.modelNone}</option>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {strings.machineModels[m.id]}
                      </option>
                    ))}
                  </select>
                  {model && (
                    <p className="tip" id="xModelNote">
                      {model.maxStitches || model.maxColors
                        ? strings.limits.someStated(strings.machineModels[model.id])
                        : strings.limits.noneStated(strings.machineModels[model.id])}
                    </p>
                  )}
                </div>
              )}
              <div className="control">
                <label htmlFor="xMaxStitches">{strings.limits.maxStitches}</label>
                <input
                  id="xMaxStitches"
                  type="number"
                  step={1000}
                  min={1000}
                  value={draft.maxStitches}
                  aria-invalid={badStitches || undefined}
                  aria-describedby={badStitches ? 'xMaxStitchesBad' : undefined}
                  onChange={(e) => onLimit('maxStitches', e.target.value)}
                />
                {badStitches && (
                  <p className="warn" id="xMaxStitchesBad">
                    {strings.limits.badStitches}
                  </p>
                )}
              </div>
              <div className="control">
                <label htmlFor="xMaxColors">{strings.limits.maxColors}</label>
                <input
                  id="xMaxColors"
                  type="number"
                  min={1}
                  max={99}
                  value={draft.maxColors}
                  aria-invalid={badColors || undefined}
                  aria-describedby={badColors ? 'xMaxColorsBad' : undefined}
                  onChange={(e) => onLimit('maxColors', e.target.value)}
                />
                {badColors && (
                  <p className="warn" id="xMaxColorsBad">
                    {strings.limits.badColors}
                  </p>
                )}
              </div>
            </details>
            <div className="control">
              <label htmlFor="xFabric">{strings.exp.fabricLabel}</label>
              <select id="xFabric" value={doc.fabric} onChange={(e) => onFabric(e.target.value)}>
                {FABRIC_IDS.map((id) => (
                  <option key={id} value={id}>
                    {fabricLabel(id, tuning)}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="btn plain"
              id="xTune"
              onClick={() => openTune('fix', doc.fabric, 'export')}
            >
              {strings.exp.tune}
            </button>
            <div ref={statsBox}>{statsBody}</div>
          </div>
        </div>
        {/* shown with no stitches too: the warnings are what says why nothing stitched */}
        <div className="warn" id="expWarn" hidden={!result || !notes.length}>
          {notes.map((t, i) => (
            <Fragment key={t}>
              {i > 0 && <br />}
              {t}
            </Fragment>
          ))}
        </div>
        {result && fontMissing(result.warnings) && (
          // a letter style that couldn't load is tried again (#126, from #97)
          <p>
            <button
              type="button"
              className="btn"
              id="xFontRetry"
              onClick={() => void ensurePlan().catch(() => {})}
            >
              {strings.exp.tryAgain}
            </button>
          </p>
        )}
        <p className="label" style={{ marginTop: 18 }}>
          {strings.exp.threadsLabel}
        </p>
        <ul className="threads" id="threads" ref={threadsBox}>
          {canSave &&
            threads.map((t) => (
              <Fragment key={t.n}>
                <li className={t.steps.length ? 'has-steps' : undefined}>
                  <span className="n">{t.n}</span>
                  <span className="dot" style={{ background: rgbCSS(t.rgb) }}></span>
                  {t.name}
                  <span className="cnt">{strings.exp.threadCount(t.yards, t.stitches)}</span>
                </li>
                {t.steps.map((s, i) => (
                  <li key={i} className="step">
                    {s}
                  </li>
                ))}
              </Fragment>
            ))}
        </ul>
        <div className="control" style={{ marginTop: 18, maxWidth: 420 }}>
          <label htmlFor="fmt">{strings.exp.formatLabel}</label>
          <select id="fmt" value={fmt} onChange={(e) => onFormat(e.target.value)}>
            {FORMAT_ORDER.map((f) => (
              <option key={f} value={f}>
                {strings.exp.formats[f]}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="btn primary huge"
          id="saveExp"
          style={{ marginTop: 12 }}
          disabled={!canSave}
          onClick={onSave}
        >
          {saved ? strings.exp.saved : strings.exp.saveButton[fmt]}
        </button>
        <ol className="steps-list" id="saveSteps">
          {strings.exp.steps[fmt].map((p, i) => (
            <li key={i}>{parts(p)}</li>
          ))}
          {fmt === 'vp3' && result && result.stops.length > 0 && (
            <li id="vp3Stops">{parts(strings.exp.vp3Stops)}</li>
          )}
        </ol>
        <details className="more" id="inkDetails">
          <summary>{strings.exp.ink.summary}</summary>
          <p className="tip">{strings.exp.ink.explain}</p>
          <button
            type="button"
            className="btn"
            id="saveInk"
            disabled={!canSave || inkBusy}
            onClick={onInk}
          >
            {strings.exp.ink.button}
          </button>
          {inkNotes.length > 0 && (
            <ul className="tip small" id="inkNotes">
              {inkNotes.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
        </details>
        <div className="nav">
          <div>
            <button
              type="button"
              className="btn plain"
              id="printTemplate"
              onClick={() => void placementTemplate(doc)}
            >
              {strings.print.templateButton}
            </button>
            <button
              type="button"
              className="btn plain"
              id="printThreads"
              disabled={!canSave}
              onClick={onPrintThreads}
            >
              {strings.print.threadsButton}
            </button>
            <button
              type="button"
              className="btn plain"
              id="printColoring"
              onClick={() => void printColoring(doc)}
            >
              {strings.print.coloringButton}
            </button>
            <button
              type="button"
              className="btn plain"
              id="savePng"
              onClick={() => void savePicture(doc)}
            >
              {strings.print.pictureButton}
            </button>
          </div>
          <button type="button" className="btn" onClick={close}>
            {strings.exp.back}
          </button>
        </div>
      </div>
    </div>
  );
}
