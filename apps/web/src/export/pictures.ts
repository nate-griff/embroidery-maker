// Ported from legacy/Embroidery-Maker.html printTemplate (L4687-4704) and savePng (L4719-4727)
// (the original MVP, GPL-3.0-or-later)
// The design as a picture to save, and the actual-size placement template to print.
import { browserPath } from '../canvas/browserPath';
import { knockable, knockersAbove } from '../canvas/knock';
import { drawKnockedShape, drawObject, type DrawDeps } from '../canvas/draw';
import { ensureFonts } from '../canvas/fonts';
import { canvasMeasurer } from '../canvas/textLayout';
import { download, safeName } from '../doc/download';
import { hoopById, isShape, isText, type Hoop, type LocalDesignDoc } from '../doc/model';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { abandonPrintWindow, openPrintWindow, richHtml, writePrintPage } from './print';

/** Under Safari's canvas limit. */
export const MAX_PICTURE_PX = 16_000_000;

/** Pixels per mm for the picture, lowered where the hoop would pass the pixel cap. */
export function pictureScale(hoop: Hoop, pxPerMM: number): number {
  const cap = Math.floor(Math.sqrt(MAX_PICTURE_PX / (hoop.w * hoop.h)) * 100) / 100;
  return Math.min(pxPerMM, cap);
}

/**
 * White page, then every visible object, hoop-centred at R px per mm. With `knocked`, words that
 * clear what is under them cut it out as on the board (the coloring page); without, pictures
 * are whole, as legacy's PNG and template drew them.
 */
export function renderDesign(
  c: CanvasRenderingContext2D,
  doc: LocalDesignDoc,
  R: number,
  deps: DrawDeps,
  alpha = 1,
  knocked = false,
): void {
  const steps = renderDesignSteps(c, doc, R, deps, alpha, knocked);
  while (!steps.next().done);
}

/**
 * `renderDesign` in steps, for `runSliced` (#135): it stops after the white page and after each
 * object it draws, so a design of many objects is drawn between frames. Each object is drawn in
 * its own save and restore, so the canvas holds nothing of the drawing at a stop; the picture is
 * the same however it is driven. One object (a big picture, say) still draws in one go.
 */
export function* renderDesignSteps(
  c: CanvasRenderingContext2D,
  doc: LocalDesignDoc,
  R: number,
  deps: DrawDeps,
  alpha = 1,
  knocked = false,
): Generator<void, void, void> {
  const cw = c.canvas.width;
  const ch = c.canvas.height;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, cw, ch);
  for (const [i, o] of doc.objects.entries()) {
    if (o.hidden) continue;
    yield;
    const ks = knocked && knockable(o) ? knockersAbove(doc.objects, i, deps.measure) : [];
    c.save();
    c.setTransform(R, 0, 0, R, cw / 2, ch / 2);
    c.globalAlpha = alpha;
    if (isShape(o) && ks.length) drawKnockedShape(c, o, deps, ks);
    else drawObject(c, o, deps, ks);
    c.restore();
  }
}

/** A canvas the size of the hoop at R px per mm, or null when the browser cannot make one. */
export function newCanvas(hoop: Hoop, R: number) {
  const cv = document.createElement('canvas');
  cv.width = Math.round(hoop.w * R);
  cv.height = Math.round(hoop.h * R);
  const c = cv.getContext('2d');
  return c ? { cv, c } : null;
}

export const fontsOf = (doc: LocalDesignDoc) => [
  ...new Set(doc.objects.filter(isText).map((o) => o.font)),
];

/**
 * Wait for the design's fonts. A font that fails to load draws in the fallback face, as on the
 * board, so the picture or page is still made rather than failing silently.
 */
export async function fontsReady(doc: LocalDesignDoc): Promise<void> {
  try {
    await ensureFonts(fontsOf(doc));
  } catch {
    // fallback face
  }
}

/** What the drawing code needs in the browser: canvas text measuring and Path2D. */
export const drawDeps = (): DrawDeps => ({ measure: canvasMeasurer(), path: browserPath });

/** Save the design as a PNG (legacy savePng). Toasts when the picture could not be made. */
export async function savePicture(doc: LocalDesignDoc): Promise<void> {
  const failed = () => useEditor.getState().showToast(strings.print.pictureFailed);
  const hoop = hoopById(doc.hoop);
  const R = pictureScale(hoop, 8);
  await fontsReady(doc);
  const made = newCanvas(hoop, R);
  if (!made) return failed();
  renderDesign(made.c, doc, R, drawDeps());
  const name = safeName(doc.name);
  made.cv.toBlob((b) => {
    if (!b) return failed();
    download(b, `${name}.png`);
    useEditor.getState().showToast(strings.print.pictureSaved);
  });
}

/**
 * Print the design at actual size with a centre crosshair, 1 cm ticks and the hoop edge (legacy
 * printTemplate). The window opens before the fonts load and the picture is drawn, so the tap
 * still counts as a gesture on iPhone (#79). False when the pop-up is blocked or the page fails.
 */
export async function placementTemplate(doc: LocalDesignDoc): Promise<boolean> {
  const w = openPrintWindow();
  if (!w) return false;
  try {
    const html = await templateHtml(doc);
    if (html === null) {
      abandonPrintWindow(w);
      return false;
    }
    writePrintPage(w, strings.print.templateTitle, html);
    return true;
  } catch {
    abandonPrintWindow(w);
    return false;
  }
}

/** The placement template page's HTML, or null when no canvas could be made. */
async function templateHtml(doc: LocalDesignDoc): Promise<string | null> {
  const hoop = hoopById(doc.hoop);
  const R = pictureScale(hoop, 10);
  await fontsReady(doc);
  const made = newCanvas(hoop, R);
  if (!made) return null;
  const { cv, c } = made;
  renderDesign(c, doc, R, drawDeps(), 0.85);
  const cx = cv.width / 2;
  const cy = cv.height / 2;
  c.strokeStyle = '#000';
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(cx, 0);
  c.lineTo(cx, cv.height);
  c.moveTo(0, cy);
  c.lineTo(cv.width, cy);
  c.stroke();
  c.lineWidth = 1.5;
  const reach = Math.max(hoop.w, hoop.h);
  for (let d = -reach; d <= reach; d += 10) {
    c.beginPath();
    c.moveTo(cx + d * R, cy - 8);
    c.lineTo(cx + d * R, cy + 8);
    c.moveTo(cx - 8, cy + d * R);
    c.lineTo(cx + 8, cy + d * R);
    c.stroke();
  }
  c.setLineDash([12, 10]);
  c.strokeRect(2, 2, cv.width - 4, cv.height - 4);
  return (
    `<p style="font:15px sans-serif;margin:0 0 6px">${richHtml(strings.print.templateHelp)}</p>` +
    `<img src="${cv.toDataURL()}" style="width:${hoop.w}mm;height:${hoop.h}mm;display:block">` +
    `<div style="width:50.8mm;border-top:3px solid #000;margin-top:6px;font:12px sans-serif">${strings.print.twoInches}</div>`
  );
}
