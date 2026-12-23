// Ported from legacy/Embroidery-Maker.html runEstimate (L4552-4565) (the original MVP, GPL-3.0-or-later)
// The always-visible estimate under the hoop, read from the plan store.
import { useLayoutEffect, useRef, useState } from 'react';
import { totalYards } from '../plan/summary';
import { retryPlan, usePlan } from '../plan/store';
import { estimateFlags, somethingLeftOut } from '../plan/wording';
import { strings } from '../strings';

/** Legacy: the stage is narrow under 520 px. */
const NARROW_PX = 520;

export function EstimateBar({ onOpenExport }: { onOpenExport: () => void }) {
  const status = usePlan((s) => s.status);
  const result = usePlan((s) => s.result);
  const ref = useRef<HTMLButtonElement>(null);
  const [narrow, setNarrow] = useState(false);

  // the .stagewrap's width, on render and whenever it changes size (a panel opening narrows it
  // without a window resize); 0 (not laid out) counts as wide
  useLayoutEffect(() => {
    const measure = () => {
      const w = ref.current?.parentElement?.clientWidth ?? 0;
      setNarrow(w > 0 && w < NARROW_PX);
    };
    measure();
    window.addEventListener('resize', measure);
    const box = ref.current?.parentElement;
    const ro = typeof ResizeObserver === 'function' && box ? new ResizeObserver(measure) : null;
    if (ro && box) ro.observe(box);
    return () => {
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, []);

  let body: React.ReactNode = null;
  let onClick = onOpenExport;
  if (status === 'working') {
    body = <span className="dim">{strings.est.working}</span>;
  } else if (status === 'error') {
    body = <span className="dim">{strings.est.failed}</span>;
    onClick = retryPlan;
  } else if (status === 'ready' && result) {
    const { stats } = result;
    if (stats.stitches === 0) {
      // an item left out (a letter style that didn't load, a shape it couldn't stitch) says why
      const why = somethingLeftOut(result.warnings);
      body = <span className="dim">{why ? strings.est.notStitched : strings.est.nothing}</span>;
    } else {
      const about = strings.est.about(stats.minutes);
      const line = strings.est.line(
        stats.minutes,
        stats.stitches,
        stats.threads.length,
        narrow ? null : totalYards(stats),
      );
      body = (
        <>
          <b>{about}</b>
          {line.slice(about.length)}
          {estimateFlags(result.warnings, narrow).map((f) => (
            <span key={f}>
              {' · '}
              <span className="bad">{f}</span>
            </span>
          ))}
        </>
      );
    }
  }

  return (
    <button
      ref={ref}
      type="button"
      className="est"
      id="est"
      hidden={status === 'idle' || (status === 'ready' && !result)}
      title={strings.canvas.estTitle}
      onClick={onClick}
    >
      {body}
    </button>
  );
}
