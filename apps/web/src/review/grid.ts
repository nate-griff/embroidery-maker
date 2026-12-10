// The batch grid of the review page (review.html): every legacy font, one row each, with good / ok / hide
// buttons whose marks go to the clipboard as a JSON snippet. The page never writes files.
import type { LegacyFontEntry } from '@em/engine';

/**
 * Fonts with hairline sections that the skeleton's width statistics hide, so a grader should look
 * at them by eye (controller ruling, Task 10). A list, not engine logic.
 */
export const HAIRLINE_FONTS: readonly string[] = ['pirata-one', 'new-rocker'];

export const isHairline = (id: string): boolean => HAIRLINE_FONTS.includes(id);

/** The text of the flag, shown beside a hairline font's name in both views. */
export const HAIRLINE_FLAG = 'hairline: check by eye';

/** The catalog's `review` values a button sets. */
export const REVIEW_BUTTONS = [
  { label: 'good', value: 'good' },
  { label: 'ok', value: 'ok' },
  { label: 'hide', value: 'hidden' },
] as const;

export type ReviewMark = (typeof REVIEW_BUTTONS)[number]['value'];

/** The JSON of the marks so far, `{id: review}`, in the order given, for Nathan to paste back. */
export function reviewSnippet(marks: ReadonlyMap<string, ReviewMark>): string {
  return JSON.stringify(Object.fromEntries(marks), null, 2);
}

/** A flag element for a hairline font, or null. */
export function hairlineFlag(id: string, doc: Document): HTMLElement | null {
  if (!isHairline(id)) return null;
  const span = doc.createElement('span');
  span.className = 'hairline';
  span.dataset.hairline = id;
  span.textContent = HAIRLINE_FLAG;
  return span;
}

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // no clipboard (insecure context): the textarea below holds the same text to copy by hand
  }
}

export interface GridDeps {
  fonts: readonly LegacyFontEntry[];
  /** The three-pane SVG of "Ken 123" in the font, at its minimum size. */
  renderSvg(entry: LegacyFontEntry): Promise<string>;
}

/** Fills `root` with one row per font and renders them one after another, yielding between fonts. */
export function mountGrid(root: HTMLElement, deps: GridDeps): void {
  const doc = root.ownerDocument;
  const marks = new Map<string, ReviewMark>();
  root.replaceChildren();
  const status = doc.createElement('p');
  status.id = 'grid-status';
  const out = doc.createElement('textarea');
  out.id = 'marks';
  out.readOnly = true;
  out.placeholder = 'Marks appear here as JSON, and are copied to the clipboard on every click.';
  root.append(status, out);

  const rows = deps.fonts.map((entry) => {
    const row = doc.createElement('div');
    row.className = 'row';
    row.dataset.font = entry.id;
    const head = doc.createElement('div');
    const name = doc.createElement('strong');
    name.textContent = `${entry.label} `;
    const meta = doc.createElement('span');
    meta.textContent = `(${entry.id}, ${entry.cat})`;
    head.append(name, meta);
    const flag = hairlineFlag(entry.id, doc);
    if (flag) head.append(flag);
    const buttons = doc.createElement('div');
    for (const b of REVIEW_BUTTONS) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.textContent = b.label;
      btn.dataset.review = b.value;
      btn.addEventListener('click', () => {
        marks.set(entry.id, b.value);
        for (const o of buttons.querySelectorAll('button')) {
          o.classList.toggle('on', o === btn);
        }
        out.value = reviewSnippet(marks);
        void copy(out.value);
      });
      buttons.append(btn);
    }
    const pic = doc.createElement('div');
    pic.className = 'pic';
    pic.textContent = 'waiting…';
    row.append(head, buttons, pic);
    root.append(row);
    return { entry, pic };
  });

  void (async () => {
    let done = 0;
    for (const { entry, pic } of rows) {
      status.textContent = `Rendering ${done + 1} of ${rows.length}: ${entry.id}`;
      await new Promise((r) => setTimeout(r, 0)); // let the browser paint the status
      try {
        pic.innerHTML = await deps.renderSvg(entry);
      } catch (e) {
        pic.textContent = `failed: ${e instanceof Error ? e.message : String(e)}`;
      }
      done++;
    }
    status.textContent = `Rendered ${rows.length} fonts.`;
  })();
}
