// Ported from legacy/Embroidery-Maker.html TEST_SHEET, TEST_SETUP and printThreads (the original MVP, GPL-3.0-or-later)
// The two printed pages that are made from data: the thread list and a test sew-out's setup sheet.
import type { Hoop, StitchPlan } from '@em/engine';
import { rgbCSS } from '../components/format';
import { strings } from '../strings';
import type { TesterSpec } from '../templates/testers';
import type { ThreadRow } from './model';
import { esc, richHtml } from './print';
import { SewPlayer } from './sewPlayer';

/** The whole plan drawn by the sew player on an offscreen canvas, as a data URL ('' with no canvas). */
export function planPicture(plan: StitchPlan, hoop: Hoop, fabricCSS: string, size = 760): string {
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const c = cv.getContext('2d');
  if (!c) return '';
  const player = new SewPlayer(c, size);
  player.reset(plan, hoop, fabricCSS);
  player.drawTo(plan.records.length, true);
  return cv.toDataURL();
}

/** Legacy printThreads: the colours in order, each with its stitches and appliqué steps, then the picture. */
export function threadListHtml(name: string, rows: ThreadRow[], pictureUrl: string): string {
  const td = (s: string, extra = '') => `<td${extra}>${s}</td>`;
  const body = rows
    .map((t) => {
      const dot = `<span style="display:inline-block;width:26px;height:26px;border-radius:50%;border:1px solid #999;background:${rgbCSS(t.rgb)}"></span>`;
      const steps = t.steps
        .map((s) => `<tr>${td('')}${td('')}${td(esc(s), ' colspan="2" style="color:#555"')}</tr>`)
        .join('');
      return (
        `<tr>${td(String(t.n))}${td(dot)}${td(esc(t.name))}` +
        `${td(esc(strings.print.threadStitches(t.stitches)), ' style="color:#777"')}</tr>${steps}`
      );
    })
    .join('');
  return (
    `<h2>${esc(strings.print.threadsTitle(name))}</h2><table cellpadding="8">${body}</table>` +
    `<img src="${esc(pictureUrl)}" style="width:340px;margin-top:16px">`
  );
}

const BLANK =
  '<span style="display:inline-block;min-width:120px;border-bottom:1px solid #444">&nbsp;</span>';

/** Escape a sheet string, make its `**bold**` runs, then fill its `{...}` markers. */
const sheetHtml = (s: string): string => {
  const yn = `${esc(strings.sheet.yes)} &nbsp;/&nbsp; ${esc(strings.sheet.no)}`;
  return richHtml(s)
    .replace(/\{blank\}/g, BLANK)
    .replace(/\{yn\}/g, yn)
    .replace(/\{br\}/g, '<br>')
    .replace(/\{sp\}/g, '&nbsp; ')
    .replace(/\{sl\}/g, ' &nbsp;/&nbsp; ');
};

/** Legacy TEST_SHEET for one test sew-out, in second person (R9). */
export function testSheetHtml(spec: TesterSpec, name: string): string {
  const t = strings.sheet;
  const su = t.setup[spec.fabric];
  const li: string[] = [];
  li.push(t.items.bars(spec.bars.join(', ')));
  if (spec.rings) li.push(t.items.rings);
  li.push(t.items.blocks);
  if (spec.circle) li.push(t.items.circle(spec.circle));
  if (!spec.rings && !spec.circle) li.push(t.items.outline);
  li.push(
    t.items.squares(spec.circle ? t.purple : t.gold, spec.dens.join(', '), spec.dens.join('{sl}')),
  );
  li.push(
    t.items.letters(
      spec.letters.map((l) => `${l} ${t.inch}`).join(', '),
      spec.letters.join('{sp}'),
    ),
  );
  li.push(t.items.back);
  const rows: [string, string][] = [
    [t.rowLabels.app, t.app(strings.fabrics[spec.fabric])],
    [t.rowLabels.needle, t.needle(su.needle)],
    [t.rowLabels.thread, t.thread],
    [t.rowLabels.bobbin, t.bobbin],
    [t.rowLabels.stabilizer, strings.stabilizer[spec.fabric]],
    [t.rowLabels.topper, su.topper],
    [t.rowLabels.hooping, su.hoop],
    [t.rowLabels.speed, t.speed],
    [t.rowLabels.tension, t.tension],
  ];
  const what = strings.tpl.testWhat[spec.id as keyof typeof strings.tpl.testWhat];
  const cell = 'border:1px solid #bbb;padding:4px 8px';
  return `<h2 style="margin:0 0 2px">${esc(t.title(name || t.fallbackName))}</h2>
  <p style="margin:0 0 8px;color:#555">${esc(t.sewOn(what))}</p>
  <h3 style="margin:8px 0 4px">${esc(t.before)}</h3>
  <table style="border-collapse:collapse;font-size:15px;width:100%">
    ${rows.map(([k, v]) => `<tr><td style="${cell};font-weight:bold;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="${cell}">${sheetHtml(v)}</td></tr>`).join('')}
  </table>
  <p style="line-height:1.9">${sheetHtml(t.used)}</p>
  <h3 style="margin:8px 0 4px">${esc(t.after)}</h3>
  <ol style="line-height:1.55;margin-top:4px;font-size:16px">${li.map((x) => `<li>${sheetHtml(x)}</li>`).join('')}</ol>
  <p>${esc(t.odd)} ${BLANK}${BLANK}${BLANK}</p>
  <p>${sheetHtml(t.then)}</p>`;
}
