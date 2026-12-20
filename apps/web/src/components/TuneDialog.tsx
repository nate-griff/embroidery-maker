// Ported from legacy/Embroidery-Maker.html openTune, renderTune, setupTune, fixProblem and applyTestAnswers (the original MVP, GPL-3.0-or-later)
// The "Dial in how it sews" screen: tell it what you saw (a test sew-out or a problem) or set the
// numbers by hand. Opened from the Design panel, the export screen and the test sew-outs (R7).
import { FABRIC_IDS, FABRICS, tunedFabric, type TunableKey } from '@em/engine';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useEditor } from '../state/store';
import {
  NOTE_SEEN_KEY,
  closeTune,
  isTuned,
  tunePaste,
  tuneCode,
  tuneReset,
  tuneSet,
  tuneUndo,
  useTuneUI,
  useTuning,
  type TuneTab,
} from '../state/tuning';
import { strings } from '../strings';
import { PROBLEMS, testChanges, testQuestions } from '../tune/advice';
import { fabricLabel, fabricWord } from '../tune/words';
import { Rich } from './controls';

interface Last {
  lines: string[];
  tips: string[];
}

const TABS: readonly TuneTab[] = ['test', 'fix', 'hand'];

/** [key, min, max, step, reversed] (legacy sl(...) calls). */
const SLIDERS: readonly (readonly [TunableKey, number, number, number, boolean])[] = [
  ['dens', 0.65, 1.45, 0.05, true],
  ['pull', 0, 0.8, 0.05, false],
  ['ul', 8, 32, 1, true],
  ['satUl', 6, 26, 1, true],
  ['satMax', 3, 9, 0.5, false],
  ['minLetter', 3, 14, 0.5, false],
];

function noteSeen(): boolean {
  try {
    return localStorage.getItem(NOTE_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markNoteSeen(): void {
  try {
    localStorage.setItem(NOTE_SEEN_KEY, '1');
  } catch {
    /* storage unavailable: the note shows again next time */
  }
}

export function TuneDialog() {
  const open = useEditor((s) => s.modal === 'tune');
  if (!open) return null;
  return <TuneScreen />;
}

/** A range input that changes the settings when let go (legacy listened for `change`, not `input`). */
function TuneSlider(props: {
  k: TunableKey;
  min: number;
  max: number;
  step: number;
  rev: boolean;
  value: number;
  label: string;
  onCommit: (k: TunableKey, v: number) => void;
}) {
  const { k, min, max, step, rev, value, label, onCommit } = props;
  const ref = useRef<HTMLInputElement>(null);
  const shown = rev ? -value : value;
  // Bumped on every let-go, so the thumb snaps back to the stored value even when a drag that is
  // clamped or rounded leaves the setting as it was (keying the input on the value missed that).
  const [lets, setLets] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const on = () => {
      onCommit(k, +el.value * (rev ? -1 : 1));
      setLets((n) => n + 1);
    };
    el.addEventListener('change', on);
    return () => el.removeEventListener('change', on);
  }, [k, rev, onCommit]);
  useLayoutEffect(() => {
    if (ref.current && +ref.current.value !== shown) ref.current.value = String(shown);
  }, [shown, lets]);
  return (
    <input
      ref={ref}
      type="range"
      min={rev ? -max : min}
      max={rev ? -min : max}
      step={step}
      defaultValue={shown}
      data-tsl={k}
      data-rev={rev ? 1 : 0}
      aria-label={label}
    />
  );
}

function TuneScreen() {
  const tab = useTuneUI((s) => s.tab);
  const fab = useTuneUI((s) => s.fabric);
  const tuning = useTuning((s) => s.tuning);
  const log = useTuning((s) => s.log);
  const canUndo = useTuning((s) => s.canUndo);
  const [showNote] = useState(() => !noteSeen());
  const [last, setLast] = useState<Last | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | undefined>>({});
  const [paste, setPaste] = useState(false);
  const [pasted, setPasted] = useState('');
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (showNote) markNoteSeen();
  }, [showNote]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape in the paste box would lose a half-pasted code, so it closes only from elsewhere.
      if (e.key === 'Escape' && !(e.target instanceof HTMLTextAreaElement)) closeTune();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const f = tunedFabric(fab, tuning);
  const d = FABRICS[fab];
  const word = fabricWord(fab).toLowerCase();
  const toTop = () => {
    if (top.current) top.current.scrollTop = 0;
  };

  const setTab = (t: TuneTab) => {
    useTuneUI.setState({ tab: t });
    setLast(null);
  };
  const setFab = (v: string) => {
    const id = FABRIC_IDS.find((k) => k === v);
    if (!id) return;
    useTuneUI.setState({ fabric: id });
    setAnswers({});
    setLast(null);
  };

  const fix = (k: string) => {
    const P = PROBLEMS.find((p) => p.k === k);
    if (!P) return;
    const lines = P.fix ? tuneSet(fab, P.fix(f), P.label) : [];
    setLast({
      lines: lines.length
        ? lines
        : [P.fix ? strings.tune.result.atLimit : strings.tune.result.machine],
      tips: P.tip ? [strings.tune.tips[P.tip]] : [],
    });
    toTop();
  };

  const apply = () => {
    const { changes, tips } = testChanges(fab, f, answers);
    const lines = tuneSet(fab, changes, strings.tune.why.test);
    setLast({
      lines: lines.length ? lines : [strings.tune.result.noChange],
      tips: tips.map((t) => strings.tune.tips[t]),
    });
    setAnswers({});
    toTop();
  };

  const byHand = (k: TunableKey, v: number) => {
    const ch: Partial<Record<TunableKey, number>> = { [k]: v };
    if (k === 'ul') ch.satUl = Math.round(v * 0.75);
    tuneSet(fab, ch, strings.tune.why.hand);
    setLast(null);
  };

  const share = () => {
    const code = tuneCode();
    const show = () => {
      setPaste(false);
      setLast({ lines: [strings.tune.copyThis, code], tips: [] });
    };
    const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (clip && typeof clip.writeText === 'function') {
      clip.writeText(code).then(() => useEditor.getState().showToast(strings.tune.copied), show);
    } else show();
  };

  const body = (() => {
    if (tab === 'test') {
      const { spec, qs } = testQuestions(fab);
      const name = strings.tpl.names[spec.id as keyof typeof strings.tpl.names] ?? spec.id;
      return (
        <>
          <p className="lead">
            <Rich text={strings.tune.testLead(name)} />
          </p>
          {qs.map((q) => (
            <div className="tq" key={q.k}>
              <p>
                <Rich text={q.q} />
              </p>
              {q.opts && (
                <div className="chips">
                  {q.opts.map(([v, l]) => (
                    <button
                      type="button"
                      key={v}
                      className={'opt' + (answers[q.k] === v ? ' on' : '')}
                      data-tq={q.k}
                      data-tv={v}
                      onClick={() =>
                        setAnswers((a) => ({ ...a, [q.k]: a[q.k] === v ? undefined : v }))
                      }
                    >
                      {l}
                    </button>
                  ))}
                </div>
              )}
              {q.nums && (
                <div className="chips">
                  {q.nums.map(([k, l]) => (
                    <label className="tnum" key={k}>
                      {l}{' '}
                      <input
                        type="number"
                        inputMode="decimal"
                        min={10}
                        max={40}
                        step={0.5}
                        data-tnum={k}
                        value={answers[k] ?? ''}
                        onChange={(e) => setAnswers((a) => ({ ...a, [k]: e.target.value }))}
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>
          ))}
          <button type="button" className="btn primary huge" data-tact="apply" onClick={apply}>
            {strings.tune.apply}
          </button>
        </>
      );
    }
    if (tab === 'fix') {
      return (
        <>
          <p className="lead">{strings.tune.fixLead}</p>
          <div className="tprob">
            {PROBLEMS.map((p) => (
              <button
                type="button"
                key={p.k}
                className="opt"
                data-tprob={p.k}
                onClick={() => fix(p.k)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </>
      );
    }
    return (
      <>
        <p className="lead">
          <Rich text={strings.tune.handLead(word)} />
        </p>
        {SLIDERS.map(([k, min, max, step, rev]) => {
          const S = strings.tune.sliders[k];
          const v = f[k];
          return (
            <div className="tslider" key={k}>
              <div className="trow">
                <b>{S.label}</b>
                <span>
                  {strings.tune.value[k](v)}{' '}
                  {v !== d[k] ? (
                    <button
                      type="button"
                      className="btn plain tback"
                      data-tdef={k}
                      onClick={() => {
                        tuneSet(fab, { [k]: d[k] }, strings.tune.why.handDefault);
                        setLast(null);
                      }}
                    >
                      {strings.tune.normalSlider(strings.tune.value[k](d[k]))}
                    </button>
                  ) : (
                    <span className="dim">{strings.tune.normalMark}</span>
                  )}
                </span>
              </div>
              <TuneSlider
                k={k}
                min={min}
                max={max}
                step={step}
                rev={rev}
                value={v}
                label={S.label}
                onCommit={byHand}
              />
              <p className="tip small">{S.help}</p>
            </div>
          );
        })}
        <label className="check">
          <input
            type="checkbox"
            data-tedge
            checked={!!f.edgeRun}
            onChange={(e) => {
              tuneSet(fab, { edgeRun: e.target.checked }, strings.tune.why.hand);
              setLast(null);
            }}
          />{' '}
          {strings.tune.edge} <span className="dim">{strings.tune.edgeHint}</span>
        </label>
      </>
    );
  })();

  const entries = log[fab] ?? [];
  const tuned = isTuned(fab);
  return (
    <div
      className="modal"
      id="tune"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tuneTitle"
      ref={top}
    >
      <div className="mcard" style={{ width: 'min(820px, 100%)' }}>
        <div className="mhead">
          <h2 id="tuneTitle">{strings.tune.title}</h2>
          <button
            type="button"
            className="x"
            data-tclose
            aria-label={strings.tune.close}
            onClick={closeTune}
          >
            ✕
          </button>
        </div>
        {showNote && (
          <p className="warn" id="tuneOldNote">
            {strings.tune.oldNote}
          </p>
        )}
        <div className="control" style={{ maxWidth: 460 }}>
          <label htmlFor="tFabric">{strings.tune.fabric}</label>
          <select id="tFabric" value={fab} onChange={(e) => setFab(e.target.value)}>
            {FABRIC_IDS.map((k) => (
              <option key={k} value={k}>
                {fabricLabel(k, tuning)}
              </option>
            ))}
          </select>
        </div>
        <div className="seg" style={{ margin: '12px 0 6px' }}>
          {TABS.map((t) => (
            <button
              type="button"
              key={t}
              className={'opt' + (tab === t ? ' on' : '')}
              data-ttab={t}
              onClick={() => setTab(t)}
            >
              {strings.tune.tabs[t]}
            </button>
          ))}
        </div>
        <div id="tBody">
          {last && (
            <div className="tresult">
              <b>
                {last.lines.length > 0 && last.lines[0]!.includes('→')
                  ? strings.tune.changedFor(word)
                  : ''}
              </b>
              <ul>
                {last.lines.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
              {last.tips.map((t) => (
                <p className="ttip" key={t}>
                  {strings.tune.tipLine(t)}
                </p>
              ))}
              {canUndo && (
                <button
                  type="button"
                  className="btn plain"
                  data-tact="undo"
                  style={{ padding: '4px 8px', margin: 0 }}
                  onClick={() => {
                    if (tuneUndo()) setLast({ lines: [strings.tune.result.undone], tips: [] });
                  }}
                >
                  {strings.tune.undo}
                </button>
              )}
              <span className="tip small">{strings.tune.afterTip}</span>
            </div>
          )}
          {body}
          <div className="tfoot">
            {tuned ? (
              <button
                type="button"
                className="btn"
                data-tact="reset"
                onClick={() => setLast({ lines: tuneReset(fab), tips: [] })}
              >
                {strings.tune.foot.reset(word)}
              </button>
            ) : (
              <span className="tip small">{strings.tune.foot.normal}</span>
            )}
            <button type="button" className="btn plain" data-tact="share" onClick={share}>
              {strings.tune.foot.share}
            </button>
            <button
              type="button"
              className="btn plain"
              data-tact="paste"
              onClick={() => setPaste((p) => !p)}
            >
              {strings.tune.foot.paste}
            </button>
            {paste && (
              <div style={{ width: '100%' }}>
                <textarea
                  id="tPaste"
                  rows={3}
                  style={{ width: '100%', font: '15px monospace' }}
                  placeholder={strings.tune.foot.pasteHere}
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                />
                <button
                  type="button"
                  className="btn primary"
                  data-tact="pasteok"
                  onClick={() => {
                    const lines = tunePaste(pasted);
                    setPaste(false);
                    setPasted('');
                    setLast({ lines, tips: [] });
                  }}
                >
                  {strings.tune.foot.pasteOk}
                </button>
              </div>
            )}
            {entries.length > 0 && (
              <details style={{ width: '100%' }}>
                <summary className="tip small">{strings.tune.foot.changes(entries.length)}</summary>
                <ul className="tip small">
                  {entries
                    .slice()
                    .reverse()
                    .map((e, i) => (
                      <Fragment key={i}>
                        <li>
                          {e.d}: {e.what}
                        </li>
                      </Fragment>
                    ))}
                </ul>
              </details>
            )}
          </div>
        </div>
        <div className="nav">
          <span />
          <button type="button" className="btn primary" data-tclose onClick={closeTune}>
            {strings.tune.done}
          </button>
        </div>
      </div>
    </div>
  );
}
