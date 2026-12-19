// Ported from legacy/Embroidery-Maker.html wDrawCut, wComputeMask, canvasPoint and the #w2 handlers (the original MVP, GPL-3.0-or-later)
// Step 2 of the picture wizard: draw a loop round the part of the photo you want.
import { useEffect, useRef } from 'react';
import { Rich } from '../components/controls';
import { setStep, setWizardSource, useWizard } from '../state/wizard';
import type { PictureSource } from '../state/pictureSources';
import { strings } from '../strings';
import { computeMask, cutBackground } from './mask';

type Pt = [number, number];

const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pathLen = (pts: Pt[]): number => {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1] as Pt, pts[i] as Pt);
  return s;
};

/** Is a drawn path a loop worth keeping? More than 8 points and longer than 15% of the short side. */
export function isLoop(pts: Pt[], w: number, h: number): boolean {
  return pts.length > 8 && pathLen(pts) > Math.min(w, h) * 0.15;
}

/**
 * The photo with the cut shown on it, as RGBA (legacy wDrawCut): with a cut, the mask's edge in
 * rose and everything outside it washed out; without one, the plain photo. Pure, so it is tested.
 */
export function cutPixels(src: PictureSource, hasCut: boolean): Uint8ClampedArray {
  const { w, h, rgb, mask } = src;
  const d = new Uint8ClampedArray(4 * w * h);
  for (let i = 0; i < w * h; i++) {
    d[4 * i] = rgb[3 * i] as number;
    d[4 * i + 1] = rgb[3 * i + 1] as number;
    d[4 * i + 2] = rgb[3 * i + 2] as number;
    d[4 * i + 3] = 255;
  }
  if (!hasCut) return d;
  for (let i = 0; i < w * h; i++) {
    if (mask[i]) {
      const x = i % w;
      if (
        x === 0 ||
        x === w - 1 ||
        i < w ||
        i >= w * h - w ||
        !mask[i - 1] ||
        !mask[i + 1] ||
        !mask[i - w] ||
        !mask[i + w]
      ) {
        d[4 * i] = 181;
        d[4 * i + 1] = 71;
        d[4 * i + 2] = 107;
      }
    } else {
      for (let c = 0; c < 3; c++) d[4 * i + c] = 255 - (255 - (d[4 * i + c] as number)) * 0.18;
    }
  }
  return d;
}

/** Paint the photo with the cut drawn on it, and the loop being drawn (legacy wDrawCut). */
function paint(cv: HTMLCanvasElement, src: PictureSource, hasCut: boolean, drawing: Pt[] | null) {
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const { w, h } = src;
  const img = ctx.createImageData(w, h);
  img.data.set(cutPixels(src, hasCut));
  ctx.putImageData(img, 0, 0);
  if (drawing && drawing.length > 1) {
    ctx.strokeStyle = '#b5476b';
    ctx.lineWidth = Math.max(3, w / 200);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(...(drawing[0] as Pt));
    for (const p of drawing) ctx.lineTo(...p);
    ctx.stroke();
  }
}

export function StepCut() {
  const src = useWizard((s) => s.src);
  const cv = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<Pt[] | null>(null);
  const hasCut = !!src && (src.whole || src.loop !== null);

  const redraw = (s: PictureSource, cut: boolean) => {
    if (cv.current) paint(cv.current, s, cut, drawing.current);
  };
  useEffect(() => {
    if (src && cv.current) paint(cv.current, src, hasCut, null);
  }, [src, hasCut]);
  if (!src) return null;

  /** Store a new choice and its mask. */
  const choose = (patch: Partial<PictureSource>) => {
    const next = { ...src, ...patch };
    next.mask = computeMask(next);
    Object.assign(next, cutBackground(next));
    setWizardSource(next);
  };
  const clear = () =>
    setWizardSource({
      ...src,
      loop: null,
      whole: false,
      bg: null,
      bgMode: 'off',
      mask: new Uint8Array(src.w * src.h),
    });

  const point = (e: React.PointerEvent<HTMLCanvasElement>): Pt => {
    const r = e.currentTarget.getBoundingClientRect();
    const sx = r.width ? src.w / r.width : 1;
    const sy = r.height ? src.h / r.height : 1;
    return [(e.clientX - r.left) * sx, (e.clientY - r.top) * sy];
  };

  return (
    <section id="w2">
      <p className="lead">
        <Rich text={strings.wizard.lead2} />
      </p>
      <div className="stage">
        <canvas
          id="wCut"
          ref={cv}
          width={src.w}
          height={src.h}
          role="img"
          aria-label={strings.wizard.cutLabel}
          onPointerDown={(e) => {
            drawing.current = [point(e)];
            e.currentTarget.setPointerCapture?.(e.pointerId);
            clear();
          }}
          onPointerMove={(e) => {
            const pts = drawing.current;
            if (!pts) return;
            const p = point(e);
            if (dist(p, pts[pts.length - 1] as Pt) > 2) {
              pts.push(p);
              redraw(src, false);
            }
          }}
          onPointerUp={() => {
            const pts = drawing.current;
            if (!pts) return;
            drawing.current = null;
            if (isLoop(pts, src.w, src.h)) choose({ loop: pts, whole: false });
            else redraw(src, false);
          }}
          onPointerCancel={() => {
            // a touch the browser took over (a scroll, a call): drop the half-drawn loop, so the
            // next move doesn't carry on from it (#85)
            if (!drawing.current) return;
            drawing.current = null;
            redraw(src, false);
          }}
        />
      </div>
      <label className="check">
        <input
          type="checkbox"
          id="tighten"
          checked={src.tighten}
          onChange={(e) => {
            if (src.loop) choose({ tighten: e.target.checked });
            else setWizardSource({ ...src, tighten: e.target.checked });
          }}
        />{' '}
        {strings.wizard.tighten}
      </label>
      <div className="nav">
        <div>
          <button type="button" className="btn" id="redraw" onClick={clear}>
            {strings.wizard.redraw}
          </button>
          <button
            type="button"
            className="btn plain"
            id="whole"
            onClick={() => choose({ loop: null, whole: true })}
          >
            {strings.wizard.whole}
          </button>
        </div>
        <div>
          <button type="button" className="btn plain" data-wgo="1" onClick={() => setStep(1)}>
            {strings.wizard.back}
          </button>
          <button
            type="button"
            className="btn primary huge"
            id="toW3"
            disabled={!hasCut}
            onClick={() => setStep(3)}
          >
            {strings.wizard.next}
          </button>
        </div>
      </div>
    </section>
  );
}
