// Ported from legacy/Embroidery-Maker.html drawTplThumb (the original MVP, GPL-3.0-or-later)
import { drawObject, type DrawDeps } from '../canvas/draw';
import { unionBox } from '../canvas/geometry';
import type { DesignObject } from '../doc/model';
import type { DraftObject } from './helpers';

/** Draw a template's objects on a card or the preview, fitted with an 8px margin on the cream page. */
export function drawTplThumb(cv: HTMLCanvasElement, objs: DraftObject[], deps: DrawDeps): void {
  const c = cv.getContext('2d');
  if (!c) return; // no 2D canvas (tests): the card shows its name only
  const W = cv.width;
  const H = cv.height;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#fffdf9';
  c.fillRect(0, 0, W, H);
  if (!objs.length) return;
  const list = objs as DesignObject[];
  const G = unionBox(list, deps.measure);
  const k = Math.min((W - 16) / (G[2] - G[0]), (H - 16) / (G[3] - G[1]));
  c.setTransform(k, 0, 0, k, W / 2 - ((G[0] + G[2]) / 2) * k, H / 2 - ((G[1] + G[3]) / 2) * k);
  for (const o of list) drawObject(c, o, deps);
  c.setTransform(1, 0, 0, 1, 0, 0);
}
