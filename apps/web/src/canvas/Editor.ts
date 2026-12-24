// Ported from legacy/Embroidery-Maker.html the board section (layoutView, requestRender, ResizeObserver, pointer and wheel listeners, zoom buttons) (the original MVP, GPL-3.0-or-later)
import { hoopById, type TextObject } from '../doc/model';
import { usePlan, type PlanState } from '../plan/store';
import { useEditor } from '../state/store';
import { paintPreview } from './bitmap';
import { browserPath } from './browserPath';
import { drawScene } from './draw';
import { ensureFonts } from './fonts';
import { Gestures, type PtrEvent } from './gestures';
import { setLiveGesture } from './inkText';
import { setUnplannedFonts, setUnplannedWords } from './knock';
import { sharedMeasurer, type TextMeasurer } from './textLayout';
import { layoutView, ZOOM_STEP, zoomAt, zoomFit, type View } from './view';

/** The board's pointer for a tool (legacy setTool and the bucket mode buttons). */
function boardCursor(tool: string, bucketMode: string): string {
  if (tool === 'brush' || tool === 'eraser') return 'none';
  if (tool === 'bucket') return bucketMode === 'erase' ? 'not-allowed' : 'cell';
  return 'default';
}

export interface EditorOptions {
  context?: (c: HTMLCanvasElement) => CanvasRenderingContext2D | null;
  measure?: TextMeasurer;
  raf?: (cb: () => void) => number;
}

/** Owns the board canvas: sizing, the view, redraws (one per frame) and the pointer and wheel events. */
export class Editor {
  private v: View = {
    w: 0,
    h: 0,
    s: 1,
    ox: 0,
    oy: 0,
    zoom: 1,
    panX: 0,
    panY: 0,
    coarse: false,
  };
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly measure: TextMeasurer;
  private readonly raf: (cb: () => void) => number;
  private readonly gestures: Gestures;
  private readonly unsub: () => void;
  private readonly unsubPlan: () => void;
  private readonly ro: ResizeObserver | null;
  private readonly fonts = new Set<string>();
  /** The objects list `loadFonts` last looked through: a change that keeps it (a tool, the selection) skips the scan. */
  private scanned: readonly unknown[] | null = null;
  private readonly off: (() => void)[] = [];
  /** Stops listening for the current device pixel ratio's media query. */
  private dprOff: (() => void) | null = null;
  private pending = false;
  private destroyed = false;
  private cursor: [number, number] | null = null;
  private hoopId: string;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    opts: EditorOptions = {},
  ) {
    this.ctx = (opts.context ?? ((c) => c.getContext('2d')))(canvas);
    this.measure = opts.measure ?? sharedMeasurer();
    this.raf = opts.raf ?? ((cb) => requestAnimationFrame(cb));
    this.v.coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.hoopId = useEditor.getState().doc.hoop;
    this.gestures = new Gestures({
      get: () => useEditor.getState(),
      actions: useEditor.getState(),
      view: () => this.v,
      setView: (v) => {
        this.v = v;
        this.schedule();
      },
      measure: this.measure,
    });
    this.layout();
    this.unsub = useEditor.subscribe((s) => {
      setLiveGesture(s.busy);
      if (s.doc.hoop !== this.hoopId) {
        this.hoopId = s.doc.hoop;
        this.layout();
        // A new hoop starts at the whole board (legacy L3228).
        this.v = zoomFit(this.v, this.hoop());
      }
      this.canvas.style.cursor = boardCursor(s.tool, s.bucketMode);
      this.loadFonts();
      this.schedule();
    });
    // #90: words in a letter style the planner couldn't load, or that it couldn't plan, clear
    // nothing on the board either.
    // Only a ready plan says which (a plan in progress keeps the last answer).
    const onPlan = (p: PlanState) => {
      if (p.status !== 'ready' || !p.result) return;
      const ws = p.result.warnings;
      const failed = ws.flatMap((w) => (w.code === 'font-unavailable' ? [w.font] : []));
      const notPlanned = ws.flatMap((w) => (w.code === 'object-not-planned' ? [w.objectId] : []));
      // both sets are always updated (no short-circuit), then the board redraws if either changed
      const fontsChanged = setUnplannedFonts(failed);
      if (setUnplannedWords(notPlanned) || fontsChanged) this.schedule();
    };
    onPlan(usePlan.getState());
    this.unsubPlan = usePlan.subscribe(onPlan);
    this.canvas.style.cursor = boardCursor(
      useEditor.getState().tool,
      useEditor.getState().bucketMode,
    );
    this.ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null;
    this.ro?.observe(canvas);
    this.listen();
    this.watchDpr();
    this.loadFonts();
    this.schedule();
  }

  view(): View {
    return this.v;
  }

  /** True while a drag, scale, rotate or pinch is in progress (keyboard shortcuts stand down). */
  get busy(): boolean {
    return this.gestures.active;
  }

  zoomIn(): void {
    this.zoomBy(ZOOM_STEP);
  }
  zoomOut(): void {
    this.zoomBy(1 / ZOOM_STEP);
  }
  fit(): void {
    this.v = zoomFit(this.v, this.hoop());
    this.schedule();
  }

  /** Tell the store whether a drag is in progress, so undo and redo stand down meanwhile. */
  private syncBusy(): void {
    useEditor.getState().setBusy(this.gestures.active);
  }

  destroy(): void {
    this.destroyed = true;
    useEditor.getState().setBusy(false);
    setLiveGesture(false);
    this.unsub();
    this.unsubPlan();
    this.ro?.disconnect();
    for (const f of this.off) f();
    this.off.length = 0;
    this.dprOff?.();
    this.dprOff = null;
    paintPreview.clear(); // a stroke cut off by the unmount never commits (#88)
  }

  private hoop() {
    return hoopById(useEditor.getState().doc.hoop);
  }

  /** Zoom about the middle of the hoop area (legacy: view.w / 2, view.cy0). */
  private zoomBy(factor: number): void {
    const v = this.v;
    this.v = zoomAt(v, this.hoop(), v.w / 2, v.oy - v.panY, factor);
    this.schedule();
  }

  /** Size the backing store by the device pixel ratio, then lay the hoop out in it. */
  private layout(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
    this.v = layoutView({ ...this.v, w, h }, this.hoop());
  }

  private resize(): void {
    this.layout();
    this.schedule();
  }

  /**
   * Re-size the backing store when the device pixel ratio changes (the window moved to another
   * screen, or the browser zoom changed): a size change alone fires the ResizeObserver, a ratio
   * change does not (#26). A `resolution` query matches one ratio, so each change watches the new one.
   */
  private watchDpr(): void {
    this.dprOff?.();
    this.dprOff = null;
    if (this.destroyed || typeof matchMedia !== 'function') return;
    const mq = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    if (typeof mq?.addEventListener !== 'function') return;
    const onChange = () => {
      if (this.destroyed) return;
      this.resize();
      this.watchDpr();
    };
    mq.addEventListener('change', onChange);
    this.dprOff = () => mq.removeEventListener('change', onChange);
  }

  private loadFonts(): void {
    const objects = useEditor.getState().doc.objects;
    if (objects === this.scanned) return;
    this.scanned = objects;
    for (const o of objects) {
      if (o.type !== 'text') continue;
      const font = (o as TextObject).font;
      if (typeof font !== 'string' || this.fonts.has(font)) continue;
      this.fonts.add(font);
      void ensureFonts([font]).then((ok) => {
        // A font that failed leaves the set, so the next document change tries it again.
        if (!ok) {
          this.fonts.delete(font);
          this.scanned = null;
        }
        this.schedule();
      });
    }
  }

  private schedule(): void {
    if (this.pending || this.destroyed) return;
    this.pending = true;
    this.raf(() => {
      this.pending = false;
      this.draw();
    });
  }

  private draw(): void {
    const { ctx } = this;
    if (!ctx || this.destroyed) return;
    const s = useEditor.getState();
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawScene(
      ctx,
      this.v,
      {
        doc: s.doc,
        sel: s.sel,
        multi: s.multi,
        grid: s.grid,
        pen: s.pen,
        guides: this.gestures.guides,
        cursor: this.cursor,
        paintCursor:
          s.tool === 'brush'
            ? { rMM: s.brush / 2, fill: s.color }
            : s.tool === 'eraser'
              ? { rMM: s.eraser / 2 }
              : null,
      },
      { measure: this.measure, path: browserPath },
    );
  }

  /** Board px (relative to the canvas's top left) of a mouse-like event. */
  private local(e: MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private ptr(e: PointerEvent): PtrEvent {
    const [sx, sy] = this.local(e);
    return {
      id: e.pointerId,
      sx,
      sy,
      shift: e.shiftKey,
      mod: e.ctrlKey || e.metaKey,
      pointerType: e.pointerType === 'touch' || e.pointerType === 'pen' ? e.pointerType : 'mouse',
      primary: e.isPrimary,
    };
  }

  private listen(): void {
    const c = this.canvas;
    // back online: a letter style that failed to load is tried again at once (#126, from #97)
    if (typeof window !== 'undefined') {
      const online = () => {
        this.scanned = null;
        this.loadFonts();
      };
      window.addEventListener('online', online);
      this.off.push(() => window.removeEventListener('online', online));
    }
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ) => {
      c.addEventListener(type, fn, opts);
      this.off.push(() => c.removeEventListener(type, fn, opts));
    };
    on('pointerdown', (e) => {
      if (e.button > 0) return;
      try {
        c.setPointerCapture(e.pointerId);
      } catch {
        /* not capturable: carry on without */
      }
      this.gestures.down(this.ptr(e));
      this.syncBusy();
      this.schedule();
    });
    on('pointermove', (e) => {
      const p = this.ptr(e);
      this.cursor = [p.sx, p.sy];
      this.gestures.move(p);
      this.syncBusy();
      this.schedule();
    });
    on('pointerup', (e) => {
      this.gestures.up(this.ptr(e));
      this.syncBusy();
      this.schedule();
    });
    on('pointercancel', (e) => {
      this.gestures.cancel(this.ptr(e));
      this.syncBusy();
      this.schedule();
    });
    // #30: capture lost without an up or cancel (or as the normal tail of one) ends the gesture
    on('lostpointercapture', (e) => {
      this.gestures.lost(this.ptr(e));
      this.syncBusy();
      this.schedule();
    });
    on('pointerleave', () => {
      this.cursor = null;
      this.schedule();
    });
    on(
      'wheel',
      (e) => {
        e.preventDefault();
        const [sx, sy] = this.local(e);
        this.gestures.wheel(sx, sy, e.deltaY, e.ctrlKey);
      },
      { passive: false },
    );
  }
}
