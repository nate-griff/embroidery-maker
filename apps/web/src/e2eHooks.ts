// Test-only hooks for the Playwright specs. Installed only when `__E2E__` is true, so the
// production build never contains this module.
import { inkFont } from './canvas/fonts';
import { canvasMeasurer } from './canvas/textLayout';
import { handlePoints } from './canvas/draw';
import { toScreen } from './canvas/view';
import type { Editor } from './canvas/Editor';
import { usePlan, type PlanState } from './plan/store';
import { useEditor, type EditorState } from './state/store';

type Pt = [number, number];

export interface E2EHooks {
  state(): EditorState;
  /** The plan store's state (status, key, result). */
  plan(): PlanState;
  /** mm (hoop-centred, y down) to page (viewport) px. */
  toScreen(x: number, y: number): Pt;
  /** The scale and rotate handles of an object, in page px. */
  handles(id: number): { scale: Pt; rotate: Pt };
  /** The view's zoom factor (1 = fit). */
  zoom(): number;
  flush(): Promise<void>;
  /** True once the Ink/Stitch font `id` has loaded, so its letters draw as shapes. */
  fontReady(id: string): boolean;
}

declare global {
  interface Window {
    __em?: E2EHooks;
  }
}

let editor: Editor | null = null;
let canvas: HTMLCanvasElement | null = null;

/** CanvasStage registers its Editor here (and unregisters on unmount). */
export function setE2EEditor(e: Editor | null, c: HTMLCanvasElement | null): void {
  editor = e;
  canvas = c;
}

export function installE2EHooks(flush: () => Promise<void>): void {
  const need = () => {
    if (!editor || !canvas) throw new Error('editor not ready');
    const r = canvas.getBoundingClientRect();
    return { v: editor.view(), r };
  };
  window.__em = {
    state: () => useEditor.getState(),
    plan: () => usePlan.getState(),
    toScreen(x, y) {
      const { v, r } = need();
      const [sx, sy] = toScreen(v, x, y);
      return [r.left + sx, r.top + sy];
    },
    handles(id) {
      const { v, r } = need();
      const o = useEditor.getState().doc.objects.find((q) => q.id === id);
      if (!o) throw new Error(`no object ${id}`);
      const h = handlePoints(v, o, canvasMeasurer());
      return {
        scale: [r.left + h.scale[0], r.top + h.scale[1]],
        rotate: [r.left + h.rotate[0], r.top + h.rotate[1]],
      };
    },
    zoom: () => need().v.zoom,
    flush,
    fontReady: (id) => inkFont(id) !== undefined,
  };
}
