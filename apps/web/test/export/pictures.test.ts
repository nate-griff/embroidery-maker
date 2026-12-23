import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hoopById } from '../../src/doc/model';
import {
  MAX_PICTURE_PX,
  pictureScale,
  placementTemplate,
  renderDesign,
  renderDesignSteps,
  savePicture,
} from '../../src/export/pictures';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';
import { recordingContext, withCanvas } from '../canvas/recordingContext';
import { docOf, square, words } from '../plan/fixtures';

const gate = vi.hoisted(() => ({
  release: () => {},
  p: Promise.resolve(true) as Promise<boolean>,
}));
vi.mock(import('../../src/canvas/fonts'), async (importOriginal) => ({
  ...(await importOriginal()),
  ensureFonts: () => gate.p,
}));

const measure = { width: () => 0 };
const deps = { measure, path: () => ({}) as Path2D };

/** The recording context with a `canvas` of the given size. */
function ctxOf(w: number, h: number) {
  const rec = recordingContext(measure);
  const ctx = new Proxy(rec.ctx as object, {
    get: (t, k) => (k === 'canvas' ? { width: w, height: h } : Reflect.get(t, k)),
    set: (t, k, v) => Reflect.set(t, k, v),
  }) as unknown as CanvasRenderingContext2D;
  return { rec, ctx };
}

describe('pictureScale', () => {
  it('keeps the asked scale while the canvas is under the cap', () => {
    expect(pictureScale(hoopById('medium'), 10)).toBe(10);
    expect(pictureScale(hoopById('jumbo'), 10)).toBe(10);
    expect(MAX_PICTURE_PX).toBe(16_000_000);
  });
  it('lowers it for a very large custom hoop', () => {
    expect(pictureScale(hoopById('500x500'), 10)).toBe(8);
  });
});

describe('renderDesign', () => {
  it('fills white once, then draws visible objects only', () => {
    const { rec, ctx } = ctxOf(1000, 1300);
    const doc = docOf([square({ id: 1 }), square({ id: 2, hidden: true })]);
    renderDesign(ctx, doc, 10, deps);
    const fillRects = rec.of('fillRect');
    expect(fillRects).toHaveLength(1);
    expect(fillRects[0]!.args).toEqual([0, 0, 1000, 1300]);
    expect(rec.of('setTransform')[0]!.args).toEqual([10, 0, 0, 10, 500, 650]);
    const withTwo = rec.calls.length;
    const one = ctxOf(1000, 1300);
    renderDesign(one.ctx, docOf([square({ id: 1 })]), 10, deps);
    expect(one.rec.calls.length).toBe(withTwo);
    const none = ctxOf(1000, 1300);
    renderDesign(none.ctx, docOf([]), 10, deps);
    expect(none.rec.calls.length).toBeLessThan(withTwo);
  });
});

describe('renderDesignSteps (#135)', () => {
  it('stops before each visible object and draws what renderDesign draws', () => {
    const doc = docOf([
      square({ id: 1 }),
      square({ id: 2, hidden: true }),
      square({ id: 3, x: 9 }),
    ]);
    const whole = ctxOf(1000, 1300);
    renderDesign(whole.ctx, doc, 10, deps);
    const sliced = ctxOf(1000, 1300);
    const steps = renderDesignSteps(sliced.ctx, doc, 10, deps);
    let stops = 0;
    while (!steps.next().done) stops++;
    expect(stops).toBe(2);
    expect(sliced.rec.calls).toEqual(whole.rec.calls);
  });
});

describe('renderDesign knocked (M2)', () => {
  const m = { width: (t: string) => t.length * 5 };
  const d = { measure: m, path: () => ({}) as Path2D };
  // a small traced shape sitting under words that clear their box
  const doc = docOf([
    square({ id: 1, traced: true, w: 4, h: 4 }),
    words({ id: 2, text: 'HI', x: 0, y: 0, size: 10, clearUnder: 'box' }),
  ]);
  const calls = (knock?: boolean) => {
    const r = recordingContext(m);
    const ctx = new Proxy(r.ctx as object, {
      get: (t, k) => (k === 'canvas' ? { width: 1000, height: 1300 } : Reflect.get(t, k)),
      set: (t, k, v) => Reflect.set(t, k, v),
    }) as unknown as CanvasRenderingContext2D;
    renderDesign(ctx, doc, 10, d, 1, knock);
    return r.calls.length;
  };

  it('leaves a shape the words clear out of the coloring page, and draws it otherwise', () => {
    expect(calls(true)).toBeLessThan(calls(false));
  });

  it('stays unknocked by default, as legacy saved the picture and the template', () => {
    expect(calls()).toBe(calls(false));
  });
});

describe('savePicture and placementTemplate', () => {
  let rec: ReturnType<typeof recordingContext>;
  beforeEach(() => {
    rec = recordingContext(measure);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return withCanvas(rec.ctx, this);
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAA');
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) =>
      cb(new Blob(['x'], { type: 'image/png' })),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetEditor();
  });

  it('saves a PNG named from the design and toasts', async () => {
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    await savePicture(docOf([square()]));
    expect(names).toEqual(['My-design.png']);
    expect(useEditor.getState().toast?.text).toBe(strings.print.pictureSaved);
  });

  it('prints the template at actual size with the 2-inch bar', async () => {
    const write = vi.fn();
    vi.spyOn(window, 'open').mockReturnValue({
      document: { write, close: vi.fn() },
    } as unknown as Window);
    expect(await placementTemplate(docOf([square()]))).toBe(true);
    const html = write.mock.calls[0]![0] as string;
    expect(html).toContain('<img');
    expect(html).toContain('width:100mm;height:130mm');
    expect(html).toContain('width:50.8mm');
    expect(html).toContain('<b>100% / Actual size</b>');
    expect(rec.of('setLineDash').map((c) => c.args[0])).toContainEqual([12, 10]);
    expect(rec.of('strokeRect')[0]!.args).toEqual([2, 2, 996, 1296]);
  });

  it('returns false when pop-ups are blocked', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    expect(await placementTemplate(docOf([square()]))).toBe(false);
  });

  it('opens the template window in the tap, before the fonts load (iPhone pop-up blocker, #79)', async () => {
    gate.p = new Promise<boolean>((r) => (gate.release = () => r(true)));
    const write = vi.fn();
    const open = vi.spyOn(window, 'open').mockReturnValue({
      document: { write, close: vi.fn() },
    } as unknown as Window);
    const done = placementTemplate(docOf([square()]));
    expect(open).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(write).not.toHaveBeenCalled();
    gate.release();
    expect(await done).toBe(true);
    expect(write.mock.calls[0]![0]).toContain('width:100mm;height:130mm');
    gate.p = Promise.resolve(true);
  });

  it('still prints the template when a font fails to load', async () => {
    gate.p = Promise.reject(new Error('offline'));
    gate.p.catch(() => {});
    const write = vi.fn();
    vi.spyOn(window, 'open').mockReturnValue({
      document: { write, close: vi.fn() },
    } as unknown as Window);
    expect(await placementTemplate(docOf([square()]))).toBe(true);
    expect(write).toHaveBeenCalled();
    gate.p = Promise.resolve(true);
  });

  it('closes the template window and toasts when no canvas can be made', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    const close = vi.fn();
    const write = vi.fn();
    vi.spyOn(window, 'open').mockReturnValue({
      document: { write, close: vi.fn() },
      close,
    } as unknown as Window);
    expect(await placementTemplate(docOf([square()]))).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
    expect(useEditor.getState().toast?.text).toBe(strings.print.failed);
  });

  it('toasts when the picture cannot be encoded', async () => {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((cb) => cb(null));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await savePicture(docOf([square()]));
    expect(click).not.toHaveBeenCalled();
    expect(useEditor.getState().toast?.text).toBe(strings.print.pictureFailed);
  });
});
