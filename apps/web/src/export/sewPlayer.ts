// Ported from legacy/Embroidery-Maker.html simReset and simDrawTo (L4568-4608) (the original MVP, GPL-3.0-or-later)
// Draws a stitch plan onto a canvas a few records at a time. Plan records are 0.1 mm, y down, centred
// on the hoop, as in legacy, so the scale below is per 0.1 mm.
import type { Hoop, RGB, StitchPlan } from '@em/engine';
import { rgbCSS } from '../components/format';

/** Legacy's shade: f below 1 darkens toward black, above 1 lightens toward white. */
export const shade = (c: RGB, f: number): string =>
  `rgb(${c
    .map((v) => Math.max(0, Math.min(255, Math.round(f > 1 ? v + (255 - v) * (f - 1) : v * f))))
    .join(',')})`;

/** Records drawn per animation frame: about 60 frames for each `speed` seconds (legacy L4616). */
export const stepSize = (records: number, speed: 40 | 18 | 7): number =>
  Math.max(1, Math.ceil(records / (speed * 60)));

function roundRectPath(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r0: number,
) {
  const r = Math.min(r0, w / 2, h / 2);
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

export class SewPlayer {
  /** Records drawn so far. */
  pos = 0;
  /** Index of the thread being sewn (the number of colour changes passed). */
  thread = 0;
  private plan: StitchPlan | null = null;
  private k = 1;
  private o: number;
  private prev: [number, number] | null = null;

  constructor(
    private readonly c: CanvasRenderingContext2D,
    private readonly size: number,
  ) {
    this.o = size / 2;
  }

  /** Clear to the hoop on fabric and rewind to the first record. */
  reset(plan: StitchPlan, hoop: Hoop, fabricCSS: string): void {
    const { c, size } = this;
    this.plan = plan;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#f4efe9';
    c.fillRect(0, 0, size, size);
    this.k = (size - 30) / Math.max(hoop.w * 10, hoop.h * 10);
    this.o = size / 2;
    const { k, o } = this;
    c.fillStyle = fabricCSS;
    c.beginPath();
    roundRectPath(c, o - hoop.w * 5 * k, o - hoop.h * 5 * k, hoop.w * 10 * k, hoop.h * 10 * k, 10);
    c.fill();
    c.strokeStyle = '#bfae9c';
    c.setLineDash([6, 5]);
    c.lineWidth = 1.5;
    c.stroke();
    c.setLineDash([]);
    this.pos = 0;
    this.thread = 0;
    this.prev = null;
  }

  /** Draw records from where we are up to `target`. Realistic mode gives each stitch a shadow and a highlight. */
  drawTo(target: number, realistic: boolean): void {
    const plan = this.plan;
    if (!plan) return;
    const { c, k, o } = this;
    const recs = plan.records;
    const lw = Math.max(0.8, 4 * k);
    c.lineCap = 'round';
    let dark = '';
    let light = '';
    let flat = '';
    const setCol = () => {
      const rgb = plan.threads[Math.min(this.thread, plan.threads.length - 1)]?.rgb;
      if (!rgb) return;
      dark = shade(rgb, 0.68);
      light = shade(rgb, 1.35);
      flat = rgbCSS(rgb);
    };
    setCol();
    for (; this.pos < target && this.pos < recs.length; this.pos++) {
      const r = recs[this.pos]!;
      if (r.cmd === 'color') {
        this.thread++;
        this.prev = null;
        setCol();
        continue;
      }
      if (r.cmd === 'trim') {
        this.prev = null;
        continue;
      }
      if (r.cmd === 'stop') continue;
      const X = o + r.x * k;
      const Y = o + r.y * k;
      if (r.cmd === 'stitch' && this.prev) {
        const [px, py] = this.prev;
        c.beginPath();
        c.moveTo(px, py);
        c.lineTo(X, Y);
        if (realistic) {
          c.strokeStyle = dark;
          c.lineWidth = lw;
          c.stroke();
          c.beginPath();
          c.moveTo(px - lw * 0.15, py - lw * 0.15);
          c.lineTo(X - lw * 0.15, Y - lw * 0.15);
          c.strokeStyle = light;
          c.lineWidth = lw * 0.38;
          c.stroke();
        } else {
          c.strokeStyle = flat;
          c.lineWidth = lw * 0.9;
          c.stroke();
        }
      }
      this.prev = [X, Y];
    }
  }
}
