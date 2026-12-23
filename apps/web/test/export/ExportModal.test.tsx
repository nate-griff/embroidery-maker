import { fontLabel } from '../../src/fonts/catalog';
import {
  planStats,
  type DesignDoc,
  type InkstitchExport,
  type PlanResult,
  type StitchPlan,
} from '@em/engine';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TopBar } from '../../src/components/TopBar';
import { Toast } from '../../src/components/Toast';
import { TuneDialog } from '../../src/components/TuneDialog';
import { ExportModal } from '../../src/export/ExportModal';
import { openExport } from '../../src/export/open';
import type { Planner } from '../../src/plan/client';
import { planKey } from '../../src/plan/key';
import { exportNoteText, wordingContext } from '../../src/plan/wording';
import { startPlanning, usePlan } from '../../src/plan/store';
import { LIMITS_KEY, setLimits, useLimits, useMachine } from '../../src/state/machine';
import { tuneSet, useTuning } from '../../src/state/tuning';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';
import { recordingContext, withCanvas } from '../canvas/recordingContext';

/** Set `error` to make the file writer throw it (a writer error other than too many colors). */
const writerFails = vi.hoisted(() => ({ error: null as Error | null }));
vi.mock('../../src/export/writer', async (orig) => {
  const real = await orig<typeof import('../../src/export/writer')>();
  return {
    ...real,
    exportFile: (...a: Parameters<typeof real.exportFile>) => {
      if (writerFails.error) throw writerFails.error;
      return real.exportFile(...a);
    },
  };
});
import { docOf, square } from '../plan/fixtures';

/** A two-block plan: 3 stitches in red, then 4 in blue. */
function twoBlocks(): PlanResult {
  const s = (x: number, y: number) => ({ cmd: 'stitch' as const, x, y });
  const plan: StitchPlan = {
    records: [
      s(0, 0),
      s(50, 0),
      s(50, 50),
      { cmd: 'trim', x: 50, y: 50 },
      { cmd: 'color', x: 50, y: 50 },
      s(-50, 0),
      s(-50, 50),
      s(-100, 50),
      s(-100, 0),
    ],
    threads: [
      { rgb: [200, 30, 40], name: 'red' },
      { rgb: [50, 100, 200], name: 'blue' },
    ],
  };
  return {
    plan,
    ties: plan.records.map(() => false),
    asIs: plan.records.map(() => false),
    stats: planStats(plan, { removed: 0, hot: 0, worst: 0, outside: false }),
    warnings: [],
    stops: [],
  };
}

function emptyResult(): PlanResult {
  const plan: StitchPlan = { records: [], threads: [] };
  return { ...twoBlocks(), plan, stats: planStats(plan, twoBlocks().stats.safety) };
}

interface Call {
  doc: DesignDoc;
  key: string;
  resolve(r: PlanResult): void;
  reject(e: unknown): void;
}

function fakePlanner() {
  const calls: Call[] = [];
  const planner = {
    plan: vi.fn(
      (doc: DesignDoc, key: string) =>
        new Promise<PlanResult>((resolve, reject) => calls.push({ doc, key, resolve, reject })),
    ),
    svg: vi.fn(
      async () =>
        ({
          svg: '<svg/>',
          notes: [{ code: 'text-not-exported', objectId: 1 }],
        }) as unknown as InkstitchExport,
    ),
    cancel: vi.fn(),
    dispose: vi.fn(),
  } satisfies Planner;
  return { planner, calls };
}

const flush = () => act(() => vi.advanceTimersByTimeAsync(0));
const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const mount = () =>
  render(
    <>
      <TopBar />
      <ExportModal />
      <TuneDialog />
      <Toast />
    </>,
  );

let stop: () => void = () => {};
let created: Blob[];
let downloads: string[];

beforeEach(() => {
  writerFails.error = null;
  vi.useFakeTimers();
  localStorage.clear();
  useTuning.setState({ tuning: {}, log: {}, canUndo: false });
  useMachine.setState({ machine: null });
  useLimits.setState({ limits: {} });
  resetEditor();
  const rec = recordingContext({ width: () => 0 });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => rec.ctx as unknown as RenderingContext,
  );
  created = [];
  downloads = [];
  Object.assign(URL, {
    createObjectURL: vi.fn((b: Blob) => {
      created.push(b);
      return 'blob:x';
    }),
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
});
afterEach(() => {
  stop();
  stop = () => {};
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** A one-square design, planned by a fake planner, with the export screen opened. */
async function openWith(result: PlanResult | null) {
  const { planner, calls } = fakePlanner();
  act(() => useEditor.setState({ doc: docOf([square()], { name: 'Towel' }) }));
  stop = startPlanning(planner, { delayMs: 0 });
  const r = mount();
  fireEvent.click(q('#exportBtn')!);
  await flush();
  if (result) {
    calls[calls.length - 1]!.resolve(result);
    await flush();
  }
  return { ...r, planner, calls };
}

const saveBtn = () => q('#saveExp') as HTMLButtonElement;

describe('tuning', () => {
  it('shows the busy state at once after a tuneSet on its fabric, then the new plan', async () => {
    const { calls } = await openWith(twoBlocks());
    expect(saveBtn()).not.toBeDisabled();
    act(() => {
      tuneSet('woven', { pull: 0.35 }, 'test');
    });
    expect(saveBtn()).toBeDisabled();
    // the old plan's stats are gone at once, not left showing beside the busy state
    expect(document.querySelectorAll('#stats > li')).toHaveLength(0);
    await flush();
    const last = calls[calls.length - 1]!;
    expect(calls.length).toBe(2);
    last.resolve(twoBlocks());
    await flush();
    expect(saveBtn()).not.toBeDisabled();
    expect(document.querySelectorAll('#stats > li')).toHaveLength(7);
    expect(q('#stats')).toHaveTextContent(
      `${strings.exp.stats.stitches}: ${twoBlocks().stats.stitches}`,
    );
  });

  it('keeps the stats and thread list at their height while the stitches are worked out again', async () => {
    const h = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(240);
    const { calls } = await openWith(twoBlocks());
    const statsBox = q('#stats')!.parentElement!;
    act(() => {
      tuneSet('woven', { pull: 0.35 }, 'test');
    });
    expect(statsBox.style.minHeight).toBe('240px');
    expect(q('#threads')!.style.minHeight).toBe('240px');
    await flush();
    calls[calls.length - 1]!.resolve(twoBlocks());
    await flush();
    expect(statsBox.style.minHeight).toBe('');
    expect(q('#threads')!.style.minHeight).toBe('');
    h.mockRestore();
  });

  it('marks a tuned fabric in #xFabric', () => {
    act(() => {
      tuneSet('woven', { pull: 0.35 }, 'test');
    });
    act(() => useEditor.setState({ doc: docOf([square()]) }));
    mount();
    fireEvent.click(q('#exportBtn')!);
    const opt = q('#xFabric option[value="woven"]')!;
    expect(opt.textContent!.endsWith(strings.tune.tunedMark)).toBe(true);
    expect(q('#xFabric option[value="knit"]')!.textContent).toBe(strings.fabrics.knit);
  });
});

describe('#xTune', () => {
  it('opens the Dial in screen for the design fabric, and Done comes back to the export screen', async () => {
    await openWith(twoBlocks());
    const b = q('button.btn.plain#xTune')!;
    expect(b).toHaveTextContent(strings.exp.tune);
    expect(q('#xFabric')!.nextElementSibling).toBeNull();
    fireEvent.click(b);
    expect(q('#exp')).toBeNull();
    expect(q('#tune')).not.toBeNull();
    expect((q('#tFabric') as HTMLSelectElement).value).toBe('woven');
    expect(q('[data-ttab="fix"]')).toHaveClass('on');
    fireEvent.click(q('.nav [data-tclose]')!);
    expect(q('#tune')).toBeNull();
    expect(q('#exp')).not.toBeNull();
  });
});

describe('the print and picture buttons', () => {
  const stubCanvas = () => {
    const rec = recordingContext({ width: () => 0 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return withCanvas(rec.ctx, this);
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAA');
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) =>
      cb(new Blob(['x'], { type: 'image/png' })),
    );
  };

  it('sit in the .nav left group', async () => {
    await openWith(null);
    const left = q('.nav > div')!;
    expect(left.querySelector('#printTemplate')).toHaveTextContent(strings.print.templateButton);
    expect(left.querySelector('#printThreads')).toHaveTextContent(strings.print.threadsButton);
    expect(left.querySelector('#savePng')).toHaveTextContent(strings.print.pictureButton);
    expect((q('#printThreads') as HTMLButtonElement).disabled).toBe(true); // still planning
    // they draw the design, not the plan: enabled while still planning
    expect((q('#savePng') as HTMLButtonElement).disabled).toBe(false);
    expect((q('#printTemplate') as HTMLButtonElement).disabled).toBe(false);
  });

  it('Save as a picture downloads the PNG and toasts', async () => {
    await openWith(twoBlocks());
    stubCanvas();
    fireEvent.click(q('#savePng')!);
    await flush();
    expect(downloads).toEqual(['Towel.png']);
    expect(q('#toast')).toHaveTextContent(strings.print.pictureSaved);
  });

  it('Print thread list writes the thread list into the pop-up', async () => {
    await openWith(twoBlocks());
    stubCanvas();
    const write = vi.fn();
    vi.spyOn(window, 'open').mockReturnValue({
      document: { write, close: vi.fn() },
    } as unknown as Window);
    const b = q('#printThreads') as HTMLButtonElement;
    expect(b.disabled).toBe(false);
    fireEvent.click(b);
    const page = write.mock.calls[0]![0] as string;
    expect(page).toContain(strings.print.threadsTitle('Towel'));
    expect(page).toContain('width:340px');
    expect(page).toContain('src="data:image/png;base64,AAA"');
    expect(page.match(/<tr>/g)).toHaveLength(2);
  });

  it('Print thread list draws its picture on the fabric picked in Watch it sew (#95)', async () => {
    await openWith(twoBlocks());
    const rec = recordingContext({ width: () => 0 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return withCanvas(rec.ctx, this);
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAA');
    vi.spyOn(window, 'open').mockReturnValue({
      document: { write: vi.fn(), close: vi.fn() },
    } as unknown as Window);
    const css = strings.sew.fabrics[3][0];
    fireEvent.change(q('#fabric')!, { target: { value: css } });
    expect((q('#fabric') as HTMLSelectElement).value).toBe(css);
    const from = rec.calls.length;
    fireEvent.click(q('#printThreads')!);
    const fills = rec.calls.slice(from).filter((c) => c.op === 'fill');
    expect(fills.map((c) => c.state.fillStyle)).toContain(css);
  });

  it('Print as a coloring page opens the coloring page', async () => {
    await openWith(twoBlocks());
    stubCanvas();
    const rec = recordingContext({ width: () => 0 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return Object.assign(withCanvas(rec.ctx, this), {
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(4 * w * h).fill(255),
        }),
        putImageData: () => undefined,
      });
    } as never);
    vi.stubGlobal(
      'ImageData',
      class {
        constructor(public data: Uint8ClampedArray) {}
      },
    );
    const write = vi.fn();
    vi.spyOn(window, 'open').mockReturnValue({
      document: { write, close: vi.fn() },
    } as unknown as Window);
    expect(q('.nav > div')!.querySelector('#printColoring')).toHaveTextContent(
      strings.print.coloringButton,
    );
    fireEvent.click(q('#printColoring')!);
    // the page is made in chunks with a pause between them (#95), and its PNG is read back from
    // a blob by a FileReader, which settles on the real clock (#126): waitFor advances both
    await act(() =>
      vi.waitFor(() => expect(write).toHaveBeenCalled(), { timeout: 5000, interval: 5 }),
    );
    expect(write.mock.calls[0]![0]).toContain(`<title>${strings.print.coloringTitle}</title>`);
    expect(write.mock.calls[0]![0]).toMatch(/<img src="data:image\/png[^"]*"/);
    vi.unstubAllGlobals();
  });

  it('Print actual-size template opens the print page', async () => {
    await openWith(twoBlocks());
    stubCanvas();
    const write = vi.fn();
    vi.spyOn(window, 'open').mockReturnValue({
      document: { write, close: vi.fn() },
    } as unknown as Window);
    fireEvent.click(q('#printTemplate')!);
    await flush();
    expect(write.mock.calls[0]![0]).toContain('width:100mm;height:130mm');
  });
});

describe('openExport', () => {
  it('on an empty design shows the nothing toast and opens no screen', () => {
    mount();
    fireEvent.click(q('#exportBtn')!);
    expect(useEditor.getState().modal).toBeNull();
    expect(q('#exp')).toBeNull();
    expect(q('#toast')).toHaveTextContent(strings.exp.nothing);
  });

  it('with every object hidden shows the nothing toast too', () => {
    act(() => useEditor.setState({ doc: docOf([square({ hidden: true })]) }));
    openExport();
    expect(useEditor.getState().modal).toBeNull();
    expect(useEditor.getState().toast?.text).toBe(strings.exp.nothing);
  });

  it('plans the design at once and opens the screen', async () => {
    const { planner } = await openWith(null);
    expect(useEditor.getState().modal).toBe('export');
    expect(planner.plan).toHaveBeenCalledTimes(1);
  });
});

describe('ExportModal', () => {
  it('opens with the stats and one thread row per block', async () => {
    await openWith(twoBlocks());
    expect(q('#exp')).not.toBeNull();
    expect(q('#exp h2')).toHaveTextContent(strings.exp.title);
    expect(q('.lead')).toHaveTextContent(strings.exp.lead('Bernina'));
    expect(document.querySelectorAll('ul.stats#stats > li')).toHaveLength(7);
    expect(q('#stats')).toHaveTextContent(`${strings.exp.stats.stitches}: 7`);
    const rows = document.querySelectorAll('ul.threads#threads > li:not(.step)');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.querySelector('.n')).toHaveTextContent('1');
    expect(rows[1]!.querySelector('.cnt')).toHaveTextContent('4 stitches');
    expect(saveBtn()).toBeEnabled();
    expect(q('#busy4')).toBeNull();
    expect(q('#expWarn')).toHaveAttribute('hidden');
  });

  it('defaults to EXP with six file types', async () => {
    await openWith(twoBlocks());
    const fmt = q('#fmt') as HTMLSelectElement;
    expect(fmt.value).toBe('exp');
    expect([...fmt.options].map((o) => o.value)).toEqual([
      'exp',
      'pes',
      'jef',
      'vp3',
      'xxx',
      'dst',
    ]);
    expect([...fmt.options].map((o) => o.textContent)).toEqual(
      ['exp', 'pes', 'jef', 'vp3', 'xxx', 'dst'].map(
        (f) => strings.exp.formats[f as keyof typeof strings.exp.formats],
      ),
    );
    expect(saveBtn()).toHaveTextContent(strings.exp.saveButton.exp);
    expect(document.querySelectorAll('#saveSteps > li')).toHaveLength(strings.exp.steps.exp.length);
  });

  it('a machine select above Sewing on drives the file type and the lead', async () => {
    await openWith(twoBlocks());
    const sel = q('#xMachine') as HTMLSelectElement;
    expect(sel.value).toBe('bernina');
    expect(q('.lead')).toHaveTextContent(strings.exp.lead('Bernina'));
    fireEvent.change(sel, { target: { value: 'janome' } });
    expect(useMachine.getState().machine).toBe('janome');
    expect((q('#fmt') as HTMLSelectElement).value).toBe('jef');
    expect(q('.lead')).toHaveTextContent(strings.exp.lead('Janome'));
    expect(saveBtn()).toHaveTextContent(strings.exp.saveButton.jef);
  });

  it('choosing PES changes the button and steps and remembers it', async () => {
    await openWith(twoBlocks());
    fireEvent.change(q('#fmt')!, { target: { value: 'pes' } });
    expect(saveBtn()).toHaveTextContent(strings.exp.saveButton.pes);
    expect(document.querySelectorAll('#saveSteps > li')).toHaveLength(strings.exp.steps.pes.length);
    expect(localStorage.getItem('embroideryMaker.fmt')).toBe('pes');
  });

  // #71: VP3 has no stop code, so an appliqué stop is a new block in the same thread.
  it('VP3 adds a step about the same thread at fabric stops, only when the design has them', async () => {
    const withStop = twoBlocks();
    withStop.stops = [{ afterRecord: 2, kind: 'applique-placement', objectId: 1 }];
    await openWith(withStop);
    fireEvent.change(q('#fmt')!, { target: { value: 'vp3' } });
    expect(document.querySelectorAll('#saveSteps > li')).toHaveLength(
      strings.exp.steps.vp3.length + 1,
    );
    expect(q('#vp3Stops')).toHaveTextContent(strings.exp.vp3Stops.join(''));
    fireEvent.change(q('#fmt')!, { target: { value: 'pes' } });
    expect(q('#vp3Stops')).toBeNull();
  });

  it('VP3 shows no fabric-stop step for a design without stops', async () => {
    await openWith(twoBlocks());
    fireEvent.change(q('#fmt')!, { target: { value: 'vp3' } });
    expect(document.querySelectorAll('#saveSteps > li')).toHaveLength(strings.exp.steps.vp3.length);
    expect(q('#vp3Stops')).toBeNull();
  });

  it('starts on the file type used last', async () => {
    localStorage.setItem('embroideryMaker.fmt', 'jef');
    await openWith(twoBlocks());
    expect((q('#fmt') as HTMLSelectElement).value).toBe('jef');
  });

  it('ignores an unknown remembered file type', async () => {
    localStorage.setItem('embroideryMaker.fmt', 'zip');
    await openWith(twoBlocks());
    expect((q('#fmt') as HTMLSelectElement).value).toBe('exp');
  });

  it('Save downloads the bytes and shows the saved label for 2.5 s', async () => {
    await openWith(twoBlocks());
    fireEvent.click(saveBtn());
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(created[0]!.size).toBeGreaterThan(0);
    expect(downloads).toEqual(['Towel.exp']);
    expect(saveBtn()).toHaveTextContent(strings.exp.saved);
    await act(() => vi.advanceTimersByTimeAsync(2499));
    expect(saveBtn()).toHaveTextContent(strings.exp.saved);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(saveBtn()).toHaveTextContent(strings.exp.saveButton.exp);
  });

  it('a writer error other than too many colors shows a toast and downloads nothing', async () => {
    await openWith(twoBlocks());
    writerFails.error = new Error('long move');
    expect(() => fireEvent.click(saveBtn())).not.toThrow();
    expect(downloads).toEqual([]);
    expect(q('#toast')).toHaveTextContent(strings.exp.saveFailed);
    expect(saveBtn()).toHaveTextContent(strings.exp.saveButton.exp);
  });

  it('while working, Save is disabled and the busy overlay shows', async () => {
    await openWith(null);
    expect(usePlan.getState().status).toBe('working');
    expect(saveBtn()).toBeDisabled();
    expect(q('#busy4')).toHaveTextContent(strings.sew.busy);
  });

  it('on error shows the failure and Try again plans again', async () => {
    const { calls, planner } = await openWith(null);
    calls[0]!.reject(new Error('boom'));
    await flush();
    expect(usePlan.getState().status).toBe('error');
    expect(saveBtn()).toBeDisabled();
    expect(q('#exp')).toHaveTextContent(strings.exp.failed);
    const retry = [...document.querySelectorAll('#exp button')].find(
      (b) => b.textContent === strings.exp.tryAgain,
    )!;
    fireEvent.click(retry);
    await flush();
    expect(usePlan.getState().status).toBe('working');
    expect(planner.plan).toHaveBeenCalledTimes(2);
  });

  it('a plan with no stitches reads "nothing in the hoop" and cannot be saved', async () => {
    await openWith(emptyResult());
    expect(usePlan.getState().status).toBe('ready');
    expect(q('#stats')).toHaveTextContent(strings.exp.nothingInHoop);
    expect(document.querySelectorAll('#threads > li')).toHaveLength(0);
    expect(saveBtn()).toBeDisabled();
  });

  it('a plan with no stitches still shows why: the letter style that did not load', async () => {
    const r = emptyResult();
    r.warnings = [{ code: 'font-unavailable', objectId: 1, font: 'roman_ags' }];
    await openWith(r);
    expect(saveBtn()).toBeDisabled();
    expect(q('#expWarn')).not.toHaveAttribute('hidden');
    const ctx = wordingContext(useEditor.getState().doc);
    expect(q('#expWarn')!.textContent).toBe(
      strings.warn.fontUnavailable(ctx.label(1), fontLabel('roman_ags')),
    );
  });

  it('a letter style that did not load offers Try again, which plans again (#126)', async () => {
    const r = twoBlocks();
    r.warnings = [{ code: 'font-unavailable', objectId: 1, font: 'roman_ags' }];
    const { planner, calls } = await openWith(r);
    const n = planner.plan.mock.calls.length;
    fireEvent.click(q('#xFontRetry')!);
    await flush();
    expect(planner.plan).toHaveBeenCalledTimes(n + 1);
    expect(q('#xFontRetry')).toBeNull(); // working
    calls[calls.length - 1]!.resolve(twoBlocks());
    await flush();
    expect(usePlan.getState().status).toBe('ready');
    expect(q('#xFontRetry')).toBeNull(); // the letters loaded this time
  });

  it('no Try again when every letter style loaded', async () => {
    await openWith(twoBlocks());
    expect(q('#xFontRetry')).toBeNull();
  });

  it('keeps the warnings hidden while working', async () => {
    await openWith(null);
    expect(q('#expWarn')).toHaveAttribute('hidden');
  });

  it('never shows or saves a result for another design', async () => {
    await openWith(twoBlocks());
    // the store holds a ready result whose key isn't the current design's
    act(() => usePlan.setState({ key: 'other', status: 'ready', result: twoBlocks() }));
    expect(saveBtn()).toBeDisabled();
    expect(document.querySelectorAll('#threads > li')).toHaveLength(0);
    act(() =>
      usePlan.setState({
        key: planKey(useEditor.getState().doc),
        status: 'ready',
        result: twoBlocks(),
      }),
    );
    expect(saveBtn()).toBeEnabled();
  });

  it('shows the worded warnings once each', async () => {
    const r = twoBlocks();
    const outside = {
      code: 'outside-hoop' as const,
      count: 1,
      boundsMM: [0, 0, 1, 1] as [number, number, number, number],
    };
    r.warnings = [outside, outside];
    await openWith(r);
    expect(q('#expWarn')).not.toHaveAttribute('hidden');
    expect(q('#expWarn')!.textContent).toBe(strings.warn.outside);
  });

  it('Sewing on sets the fabric and plans again at once', async () => {
    const { planner } = await openWith(twoBlocks());
    const sel = q('#xFabric') as HTMLSelectElement;
    expect(sel.value).toBe('woven');
    expect(sel.options).toHaveLength(4);
    fireEvent.change(sel, { target: { value: 'towel' } });
    expect(useEditor.getState().doc.fabric).toBe('towel');
    await flush();
    expect(planner.plan).toHaveBeenCalledTimes(2);
    expect(usePlan.getState().status).toBe('working');
    expect(saveBtn()).toBeDisabled();
  });

  it('keeps the Ink/Stitch option closed; its button downloads a .svg with the notes', async () => {
    const { planner } = await openWith(twoBlocks());
    const details = q('details#inkDetails') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    const btn = [...details.querySelectorAll('button')].find(
      (b) => b.textContent === strings.exp.ink.button,
    )!;
    fireEvent.click(btn);
    await flush();
    expect(planner.svg).toHaveBeenCalledTimes(1);
    expect(downloads).toEqual(['Towel.svg']);
    expect(created[0]!.type).toBe('image/svg+xml');
    const ctx = wordingContext(useEditor.getState().doc);
    const lis = details.querySelectorAll('li');
    expect(lis).toHaveLength(1);
    expect(lis[0]!.textContent).toBe(
      exportNoteText({ code: 'text-not-exported', objectId: 1 }, ctx),
    );
  });

  it('Escape, ✕ and Back to my design close it', async () => {
    await openWith(twoBlocks());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useEditor.getState().modal).toBeNull();
    expect(q('#exp')).toBeNull();

    act(() => openExport());
    fireEvent.click(q('#exp .x')!);
    expect(q('#exp')).toBeNull();

    act(() => openExport());
    const back = [...document.querySelectorAll('#exp button')].find(
      (b) => b.textContent === strings.exp.back,
    )!;
    fireEvent.click(back);
    expect(q('#exp')).toBeNull();
  });
});

describe("your machine's limits (R13b)", () => {
  /** 1,200 stitches in three colours. */
  function bigThree(): PlanResult {
    const s = (x: number) => ({ cmd: 'stitch' as const, x, y: 0 });
    const records: StitchPlan['records'] = [];
    for (let b = 0; b < 3; b++) {
      if (b) records.push({ cmd: 'color', x: 0, y: 0 });
      for (let i = 0; i < 400; i++) records.push(s(i % 50));
    }
    const plan: StitchPlan = {
      records,
      threads: [
        { rgb: [200, 30, 40], name: 'red' },
        { rgb: [50, 100, 200], name: 'blue' },
        { rgb: [10, 200, 40], name: 'green' },
      ],
    };
    return {
      ...twoBlocks(),
      plan,
      ties: records.map(() => false),
      asIs: records.map(() => false),
      stats: planStats(plan, { removed: 0, hot: 0, worst: 0, outside: false }),
    };
  }

  it('has a collapsed details under the machine row with two empty number inputs', async () => {
    await openWith(bigThree());
    const d = q('#xLimits') as HTMLDetailsElement;
    expect(d.tagName).toBe('DETAILS');
    expect(d.open).toBe(false);
    expect(d.querySelector('summary')).toHaveTextContent(strings.limits.summary);
    const st = q('#xMaxStitches') as HTMLInputElement;
    const co = q('#xMaxColors') as HTMLInputElement;
    expect([st.value, co.value]).toEqual(['', '']);
    expect([st.step, st.min, co.min, co.max]).toEqual(['1000', '1000', '1', '99']);
    expect(
      q('#xMachine')!.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(q('#expWarn')).toHaveAttribute('hidden');
  });

  it('typing sets a limit, clearing removes it', async () => {
    await openWith(bigThree());
    fireEvent.change(q('#xMaxStitches')!, { target: { value: '1000' } });
    expect(useLimits.getState().limits).toEqual({ maxStitches: 1000 });
    expect(JSON.parse(localStorage.getItem(LIMITS_KEY)!)).toEqual({ maxStitches: 1000 });
    fireEvent.change(q('#xMaxColors')!, { target: { value: '2' } });
    expect(useLimits.getState().limits).toEqual({ maxStitches: 1000, maxColors: 2 });
    fireEvent.change(q('#xMaxStitches')!, { target: { value: '' } });
    expect(useLimits.getState().limits).toEqual({ maxColors: 2 });
  });

  it('says under the box when a typed limit is out of range and so means no limit', async () => {
    await openWith(bigThree());
    fireEvent.change(q('#xMaxStitches')!, { target: { value: '500' } });
    fireEvent.change(q('#xMaxColors')!, { target: { value: '0' } });
    expect(useLimits.getState().limits).toEqual({});
    expect(q('#xMaxStitchesBad')).toHaveTextContent(strings.limits.badStitches);
    expect(q('#xMaxColorsBad')).toHaveTextContent(strings.limits.badColors);
    expect(q('#xMaxStitches')).toHaveAttribute('aria-describedby', 'xMaxStitchesBad');
    fireEvent.change(q('#xMaxStitches')!, { target: { value: '5000' } });
    fireEvent.change(q('#xMaxColors')!, { target: { value: '' } });
    expect(q('#xMaxStitchesBad')).toBeNull();
    expect(q('#xMaxColorsBad')).toBeNull();
  });

  it('warns after the other notes when over, and never disables Save', async () => {
    await openWith(bigThree());
    fireEvent.change(q('#xMaxStitches')!, { target: { value: '1000' } });
    fireEvent.change(q('#xMaxColors')!, { target: { value: '2' } });
    const w = q('#expWarn')!;
    expect(w).not.toHaveAttribute('hidden');
    expect(w).toHaveTextContent(strings.limits.overStitches(1200, 1000));
    expect(w).toHaveTextContent(strings.limits.overColors(3, 2));
    expect(w.textContent!.indexOf('1,200')).toBeLessThan(w.textContent!.indexOf('3 colors'));
    expect(saveBtn()).not.toBeDisabled();
  });

  it('fills the boxes with the stored limits when the screen opens (#81)', async () => {
    useLimits.setState({ limits: { maxStitches: 30000, maxColors: 9 } });
    await openWith(bigThree());
    expect((q('#xMaxStitches') as HTMLInputElement).value).toBe('30000');
    expect((q('#xMaxColors') as HTMLInputElement).value).toBe('9');
    expect(q('#xMaxStitchesBad')).toBeNull();
  });

  it('keeps a half-typed limit in its box, and refills a box when the limit changes elsewhere (#81)', async () => {
    await openWith(bigThree());
    const st = q('#xMaxStitches') as HTMLInputElement;
    const co = q('#xMaxColors') as HTMLInputElement;
    // "5" on the way to 5000 stays, though it means no limit yet
    fireEvent.change(st, { target: { value: '5' } });
    expect(st.value).toBe('5');
    fireEvent.change(co, { target: { value: '4' } });
    expect(co.value).toBe('4');
    // a change made elsewhere shows in both boxes
    act(() => setLimits({ maxStitches: 8000 }));
    expect(st.value).toBe('8000');
    expect(co.value).toBe('');
    expect(q('#xMaxStitchesBad')).toBeNull();
  });

  it('takes plain digits only: "1e3" and "2.5" mean no limit and say so (#81)', async () => {
    await openWith(bigThree());
    fireEvent.change(q('#xMaxStitches')!, { target: { value: '1e4' } });
    fireEvent.change(q('#xMaxColors')!, { target: { value: '2.5' } });
    expect(useLimits.getState().limits).toEqual({});
    expect(q('#xMaxStitchesBad')).toHaveTextContent(strings.limits.badStitches);
    expect(q('#xMaxColorsBad')).toHaveTextContent(strings.limits.badColors);
    fireEvent.change(q('#xMaxStitches')!, { target: { value: ' 10000 ' } });
    expect(useLimits.getState().limits).toEqual({ maxStitches: 10000 });
  });

  it('shows nothing at exactly the limit', async () => {
    await openWith(bigThree());
    fireEvent.change(q('#xMaxColors')!, { target: { value: '3' } });
    expect(q('#expWarn')).toHaveAttribute('hidden');
  });
  describe('model presets (#82)', () => {
    const pickModel = (id: string) => fireEvent.change(q('#xModel')!, { target: { value: id } });

    it('picking a model fills its stated limit, keeps a typed unstated one, and stays editable', async () => {
      useMachine.setState({ machine: 'bernina' });
      await openWith(bigThree());
      fireEvent.change(q('#xMaxColors')!, { target: { value: '12' } });
      pickModel('bernette70deco');
      const st = q('#xMaxStitches') as HTMLInputElement;
      const co = q('#xMaxColors') as HTMLInputElement;
      expect([st.value, co.value]).toEqual(['120000', '12']);
      expect(useLimits.getState().limits).toEqual({ maxStitches: 120000, maxColors: 12 });
      expect(q('#xModelNote')).toHaveTextContent(
        strings.limits.someStated(strings.machineModels.bernette70deco),
      );
      fireEvent.change(st, { target: { value: '90000' } });
      fireEvent.change(co, { target: { value: '6' } });
      expect(useLimits.getState().limits).toEqual({ maxStitches: 90000, maxColors: 6 });
      expect((q('#xModel') as HTMLSelectElement).value).toBe('bernette70deco');
    });

    it('a model whose maker states no limit keeps the boxes as they were and says so', async () => {
      useMachine.setState({ machine: 'brother' });
      useLimits.setState({ limits: { maxStitches: 30000, maxColors: 9 } });
      await openWith(bigThree());
      pickModel('brotherPe800');
      expect((q('#xMaxStitches') as HTMLInputElement).value).toBe('30000');
      expect((q('#xMaxColors') as HTMLInputElement).value).toBe('9');
      expect(useLimits.getState().limits).toEqual({ maxStitches: 30000, maxColors: 9 });
      expect(q('#xModelNote')).toHaveTextContent(
        strings.limits.noneStated(strings.machineModels.brotherPe800),
      );
    });

    it("lists only the chosen machine's models, starts unpicked and resets on a machine change", async () => {
      useMachine.setState({ machine: 'janome' });
      await openWith(bigThree());
      const sel = () => q('#xModel') as HTMLSelectElement;
      expect(sel().value).toBe('');
      expect([...sel().options].map((o) => o.value)).toEqual(['', 'janomeMc500e', 'janomeMc550e']);
      pickModel('janomeMc500e');
      fireEvent.change(q('#xMachine')!, { target: { value: 'bernina' } });
      expect(sel().value).toBe('');
      expect(q('#xModelNote')).toBeNull();
      fireEvent.change(q('#xMachine')!, { target: { value: 'other' } });
      expect(q('#xModel')).toBeNull();
    });
  });
});
