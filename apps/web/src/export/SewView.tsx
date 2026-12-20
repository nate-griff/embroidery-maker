// Ported from legacy/Embroidery-Maker.html sim controls (L4568-4632) (the original MVP, GPL-3.0-or-later)
// "Watch it sew": the plan drawn stitch by stitch. Props only; the export screen feeds it the plan.
import type { Hoop, StitchPlan } from '@em/engine';
import { useEffect, useRef, useState } from 'react';
import { colorName } from '../components/colorName';
import { strings } from '../strings';
import { SewPlayer, stepSize } from './sewPlayer';

const SIZE = 760;
type Speed = 40 | 18 | 7;
type Raf = (cb: FrameRequestCallback) => number;

interface Progress {
  plan: StitchPlan | null;
  /** The hoop it was drawn in: a new hoop redraws the whole design, as a new plan does. */
  hoopId: string;
  playing: boolean;
  pos: number;
  thread: number;
}

export interface SewViewProps {
  plan: StitchPlan | null;
  hoop: Hoop;
  busy: boolean;
  /** requestAnimationFrame, injectable for tests. */
  raf?: Raf;
  /** Told which fabric colour is picked, for the printed thread list. */
  onFabric?: (css: string) => void;
}

const defaultRaf: Raf = (cb) => requestAnimationFrame(cb);

export function SewView({ plan, hoop, busy, raf = defaultRaf, onFabric }: SewViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<SewPlayer | null>(null);
  const playingRef = useRef(false);
  const [fabric, setFabric] = useState<string>(strings.sew.fabrics[0][0]);
  const [realistic, setRealistic] = useState(true);
  const [speed, setSpeed] = useState<Speed>(18);
  const [progress, setProgress] = useState<Progress>({
    plan: null,
    hoopId: hoop.id,
    playing: false,
    pos: 0,
    thread: 0,
  });

  const n = plan?.records.length ?? 0;
  // A different plan or hoop is a fresh, fully drawn design: progress belonging to an older one is ignored.
  const current = progress.plan === plan && progress.hoopId === hoop.id;
  const playing = current && progress.playing;
  const pos = current ? progress.pos : n;
  const thread = current ? progress.thread : 0;

  // The latest settings, for the frame loop and handlers.
  const live = useRef({ plan, hoop, fabric, realistic, speed, raf });
  useEffect(() => {
    live.current = { plan, hoop, fabric, realistic, speed, raf };
  });

  // Draw the whole design whenever what it looks like changes; that also ends any playback.
  useEffect(() => {
    playingRef.current = false;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    if (!plan) {
      // no plan (working it out, or nothing to sew): never leave an older design on show
      playerRef.current = null;
      ctx.clearRect(0, 0, SIZE, SIZE);
      return;
    }
    const player = new SewPlayer(ctx, SIZE);
    playerRef.current = player;
    player.reset(plan, hoop, fabric);
    player.drawTo(Infinity, realistic);
    return () => {
      playingRef.current = false;
    };
  }, [plan, hoop, fabric, realistic]);

  const hoopId = hoop.id;
  const finish = () => setProgress({ plan, hoopId, playing: false, pos: n, thread: 0 });

  const stop = (p: SewPlayer) => {
    playingRef.current = false;
    setProgress({ plan, hoopId, playing: false, pos: p.pos, thread: p.thread });
  };

  const play = () => {
    const player = playerRef.current;
    if (!plan || !player) return;
    if (playing) {
      stop(player);
      return;
    }
    if (player.pos >= n) player.reset(plan, hoop, fabric);
    playingRef.current = true;
    setProgress({ plan, hoopId, playing: true, pos: player.pos, thread: player.thread });
    const step = () => {
      const l = live.current;
      if (!playingRef.current || l.plan !== plan || l.hoop.id !== hoopId) return;
      player.drawTo(player.pos + stepSize(n, l.speed), l.realistic);
      if (player.pos >= n) {
        playingRef.current = false;
        setProgress({ plan, hoopId, playing: false, pos: player.pos, thread: player.thread });
        return;
      }
      setProgress({ plan, hoopId, playing: true, pos: player.pos, thread: player.thread });
      l.raf(step);
    };
    raf(step);
  };

  const scrub = (v: number) => {
    const player = playerRef.current;
    if (!plan || !player) return;
    playingRef.current = false;
    if (v < player.pos) player.reset(plan, hoop, fabric);
    player.drawTo(v, realistic);
    stop(player);
  };

  const threads = plan?.threads ?? [];
  const t = threads[Math.min(thread, threads.length - 1)];
  let info = '';
  if (plan) {
    info =
      pos >= n || !t
        ? strings.sew.finished
        : strings.sew.info(
            Math.min(thread + 1, threads.length),
            threads.length,
            colorName(t.rgb),
            Math.round((100 * pos) / n),
          );
  }

  return (
    <div>
      <div className="stage">
        <canvas id="stitchView" ref={canvasRef} width={SIZE} height={SIZE} />
        {busy && (
          <div className="busy" id="busy4">
            {strings.sew.busy}
          </div>
        )}
      </div>
      <div className="simbar">
        <button type="button" className="btn" id="simPlay" disabled={!plan} onClick={play}>
          {playing ? strings.sew.pause : strings.sew.play}
        </button>
        <select
          id="simSpeed"
          aria-label={strings.sew.speedLabel}
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value) as Speed)}
        >
          <option value="40">{strings.sew.slow}</option>
          <option value="18">{strings.sew.normal}</option>
          <option value="7">{strings.sew.fast}</option>
        </select>
        <input
          type="range"
          id="simPos"
          aria-label={strings.sew.position}
          min={0}
          max={n}
          value={pos}
          disabled={!plan}
          onChange={(e) => scrub(Number(e.target.value))}
        />
        <span id="simInfo">{info}</span>
      </div>
      <label className="check">
        <input
          type="checkbox"
          id="realistic"
          checked={realistic}
          onChange={(e) => {
            setRealistic(e.target.checked);
            finish();
          }}
        />{' '}
        {strings.sew.realistic}
      </label>
      <div className="control" style={{ marginTop: 10 }}>
        <label htmlFor="fabric">{strings.sew.fabricLabel}</label>
        <select
          id="fabric"
          value={fabric}
          onChange={(e) => {
            setFabric(e.target.value);
            onFabric?.(e.target.value);
            finish();
          }}
        >
          {strings.sew.fabrics.map(([css, name]) => (
            <option key={css} value={css}>
              {name}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
