// Ported from legacy/Embroidery-Maker.html pointerdown, pointermove, startPinch, endPointer, wheel handlers (the original MVP, GPL-3.0-or-later)
import { hoopById, type DesignObject, type LocalDesignDoc } from '../doc/model';
import type { EditorActions, EditorState } from '../state/store';
import type { Guide } from './draw';
import { handlePoints, handleRadius, multiHandlePoint } from './draw';
import { topHit, unionBox } from './geometry';
import { bucketAt, Stroke } from './paint';
import { snapAngle, snapMove } from './snap';
import type { TextMeasurer } from './textLayout';
import { layoutView, toMM, toScreen, ZOOM_MAX, ZOOM_MIN, zoomAt, type View } from './view';

export interface PtrEvent {
  id: number;
  /** Board px, relative to the board's top left. */
  sx: number;
  sy: number;
  shift: boolean;
  /** Ctrl or Meta. */
  mod: boolean;
  pointerType: 'mouse' | 'touch' | 'pen';
  /**
   * The browser's `isPrimary`: true for a mouse, a pen, or the first finger down when no other
   * finger is (#30: so a press that is primary clears fingers whose lift was never seen).
   */
  primary?: boolean;
}

export interface GestureDeps {
  get: () => EditorState;
  actions: Pick<
    EditorActions,
    | 'change'
    | 'mutate'
    | 'setSel'
    | 'clearSel'
    | 'addPenPoint'
    | 'finishPen'
    | 'setTool'
    | 'cancelLast'
    | 'beginDrawing'
    | 'showToast'
  >;
  view: () => View;
  setView: (v: View) => void;
  measure: TextMeasurer;
}

/** Screen px a pressed object must travel before it starts moving (legacy: 3). */
const MOVE_TAP_PX = 3;
/** Screen px empty-space pressing must travel before it pans the view instead of being a tap (legacy: 5). */
const PAN_TAP_PX = 5;

type Pt = [number, number];
type Anything = Record<string, number | boolean | undefined>;

interface Item {
  id: number;
  st: DesignObject;
}

type Drag =
  | { mode: 'pen'; pid: number; sp: Pt }
  | { mode: 'paint'; pid: number; stroke: Stroke }
  | { mode: 'pan'; pid: number; sp: Pt; px: number; py: number; moved: boolean }
  | {
      mode: 'move';
      pid: number;
      key: string;
      items: Item[];
      x0: number;
      y0: number;
      moved: boolean;
    }
  | {
      mode: 'scale';
      pid: number;
      key: string;
      item: Item;
      d0: number;
      moved: boolean;
    }
  | {
      mode: 'gscale';
      pid: number;
      key: string;
      items: Item[];
      ctr: Pt;
      d0: number;
      moved: boolean;
    }
  | { mode: 'rotate'; pid: number; key: string; item: Item; a0: number; moved: boolean }
  | { mode: 'pinch'; d0: number; z0: number; w0: Pt };

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const d2 = (a: Pt, b: Pt) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

let lastDownTime = 0;
/** Date.now(), made strictly increasing so two drags never share a history key. */
const stamp = () => (lastDownTime = Math.max(Date.now(), lastDownTime + 1));

export class Gestures {
  /** Snap guides to draw while a move is in progress. */
  guides: Guide[] = [];
  private drag: Drag | null = null;
  private began = false;
  /** The history key of the step this gesture began (only that step may be cancelled). */
  private beganKey = '';
  private readonly touches = new Map<number, Pt>();

  constructor(private readonly deps: GestureDeps) {}

  /** True while a move (once past the tap threshold), scale, rotate or pinch is in progress (keyboard shortcuts stand down). */
  get active(): boolean {
    const d = this.drag;
    if (!d) return false;
    if (d.mode === 'move') return d.moved; // a press that never travels is just a tap
    return (
      d.mode === 'paint' ||
      d.mode === 'scale' ||
      d.mode === 'gscale' ||
      d.mode === 'rotate' ||
      d.mode === 'pinch'
    );
  }

  private ids(): number[] {
    const s = this.deps.get();
    return s.multi.length ? s.multi : s.sel !== null ? [s.sel] : [];
  }

  private list(): DesignObject[] {
    const { objects } = this.deps.get().doc;
    return this.ids()
      .map((id) => objects.find((o) => o.id === id))
      .filter((o): o is DesignObject => !!o);
  }

  private keyFor(e: PtrEvent): string {
    return `drag${e.id}-${stamp()}`;
  }

  /** Apply `fn` to the live objects of a drag; the first call begins the history step. */
  private edit(key: string, fn: (byId: (id: number) => DesignObject | undefined) => void): void {
    const recipe = (doc: LocalDesignDoc) => fn((id) => doc.objects.find((o) => o.id === id));
    // The first move begins the history step; later moves change the doc only.
    if (this.began) this.deps.actions.mutate(recipe);
    else {
      this.began = true;
      this.beganKey = key;
      this.deps.actions.change(key, recipe);
    }
  }

  down(e: PtrEvent): void {
    const { deps } = this;
    const sp: Pt = [e.sx, e.sy];
    // #30: a primary press means no other pointer is down, so any finger still listed lost its
    // pointerup; left in, it would turn this single press into a pinch.
    if (e.primary && this.touches.size) {
      if (this.drag?.mode === 'paint') this.drag.stroke.abort();
      this.touches.clear();
      this.drag = null;
      this.began = false;
      this.guides = [];
    }
    this.touches.set(e.id, sp);
    if (this.touches.size === 2) {
      this.startPinch();
      return;
    }
    if (this.touches.size > 2 || this.drag?.mode === 'pinch') return;
    this.drag = null;
    this.began = false;
    const v = deps.view();
    const s = deps.get();
    const [x, y] = toMM(v, e.sx, e.sy);
    const HR = handleRadius(v);

    if (s.tool === 'pen') {
      this.drag = { mode: 'pen', pid: e.id, sp };
      return;
    }
    if (s.tool === 'brush' || s.tool === 'eraser') {
      this.drag = {
        mode: 'paint',
        pid: e.id,
        stroke: new Stroke(s.tool, deps, this.keyFor(e), [x, y]),
      };
      return;
    }
    if (s.tool === 'bucket') {
      bucketAt(deps, x, y, (v.coarse ? 10 : 5) / v.s);
      return;
    }
    if (s.tool !== 'select' && s.tool !== 'shape' && s.tool !== 'layers') return;

    const sel = this.list();
    if (sel.length) {
      const single = sel.length === 1 ? sel[0]! : null;
      if (!(single && (single as { locked?: boolean }).locked)) {
        const scaleAt = single
          ? handlePoints(v, single, deps.measure).scale
          : multiHandlePoint(v, sel, deps.measure);
        if (d2(sp, scaleAt) <= (HR * 1.4) ** 2) {
          if (single) {
            this.drag = {
              mode: 'scale',
              pid: e.id,
              key: this.keyFor(e),
              item: { id: single.id, st: { ...single } },
              d0: Math.hypot(x - single.x, y - single.y) || 1,
              moved: false,
            };
          } else {
            const G = unionBox(sel, deps.measure);
            const ctr: Pt = [(G[0] + G[2]) / 2, (G[1] + G[3]) / 2];
            this.drag = {
              mode: 'gscale',
              pid: e.id,
              key: this.keyFor(e),
              items: sel.map((q) => ({ id: q.id, st: { ...q } })),
              ctr,
              d0: Math.hypot(x - ctr[0], y - ctr[1]) || 1,
              moved: false,
            };
          }
          return;
        }
        if (single && d2(sp, handlePoints(v, single, deps.measure).rotate) <= (HR * 1.4) ** 2) {
          this.drag = {
            mode: 'rotate',
            pid: e.id,
            key: this.keyFor(e),
            item: { id: single.id, st: { ...single } },
            a0: Math.atan2(y - single.y, x - single.x),
            moved: false,
          };
          return;
        }
      }
    }

    const pad = (v.coarse ? 10 : 5) / v.s;
    const h = topHit(s.doc.objects, x, y, deps.measure, pad);
    if (h) {
      if (s.tool === 'shape') deps.actions.setTool('select', true);
      const ids = this.ids();
      if (e.shift || e.mod) {
        const set = new Set(ids);
        if (set.has(h.id)) set.delete(h.id);
        else set.add(h.id);
        deps.actions.setSel([...set]);
        return;
      }
      if (!ids.includes(h.id)) deps.actions.setSel([h.id]);
      const items = this.list()
        .filter((q) => !(q as { locked?: boolean }).locked)
        .map((q) => ({ id: q.id, st: { ...q } }));
      if (!items.length) return;
      this.drag = {
        mode: 'move',
        pid: e.id,
        key: this.keyFor(e),
        items,
        x0: x,
        y0: y,
        moved: false,
      };
    } else {
      this.drag = { mode: 'pan', pid: e.id, sp, px: v.panX, py: v.panY, moved: false };
    }
  }

  move(e: PtrEvent): void {
    const { deps } = this;
    const cur: Pt = [e.sx, e.sy];
    if (this.touches.has(e.id)) this.touches.set(e.id, cur);
    const d = this.drag;
    if (!d) return;
    const v = deps.view();

    if (d.mode === 'pinch') {
      if (this.touches.size < 2) return;
      const [a, b] = [...this.touches.values()] as [Pt, Pt];
      const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const hoop = hoopById(deps.get().doc.hoop);
      const zoom = clamp((d.z0 * Math.hypot(a[0] - b[0], a[1] - b[1])) / d.d0, ZOOM_MIN, ZOOM_MAX);
      const base = layoutView({ ...v, zoom, panX: 0, panY: 0 }, hoop);
      const ox = mid[0] - d.w0[0] * base.s;
      const oy = mid[1] - d.w0[1] * base.s;
      deps.setView({ ...base, ox, oy, panX: ox - v.w / 2, panY: oy - base.oy });
      return;
    }
    if (!('pid' in d) || d.pid !== e.id) return;

    if (d.mode === 'pan') {
      const dx = cur[0] - d.sp[0];
      const dy = cur[1] - d.sp[1];
      if (!d.moved && Math.hypot(dx, dy) < PAN_TAP_PX) return;
      d.moved = true;
      deps.setView(
        layoutView({ ...v, panX: d.px + dx, panY: d.py + dy }, hoopById(deps.get().doc.hoop)),
      );
      return;
    }
    if (d.mode === 'pen') return;

    const [x, y] = toMM(v, e.sx, e.sy);
    if (d.mode === 'paint') {
      d.stroke.stamp([x, y]);
      return;
    }
    if (d.mode === 'move') {
      if (!d.moved) {
        if (Math.hypot(x - d.x0, y - d.y0) * v.s < MOVE_TAP_PX) return;
        d.moved = true;
      }
      const doc = deps.get().doc;
      const moving = new Set(d.items.map((it) => it.id));
      const sn = snapMove(
        d.items.map((it) => it.st),
        x - d.x0,
        y - d.y0,
        doc.objects.filter((q) => !moving.has(q.id)),
        hoopById(doc.hoop),
        v,
        deps.measure,
      );
      this.guides = sn.guides;
      this.edit(d.key, (byId) => {
        for (const it of d.items) {
          const o = byId(it.id);
          if (o) {
            o.x = it.st.x + sn.x;
            o.y = it.st.y + sn.y;
          }
        }
      });
    } else if (d.mode === 'gscale') {
      d.moved = true;
      const f = Math.max(0.05, Math.hypot(x - d.ctr[0], y - d.ctr[1]) / d.d0);
      this.edit(d.key, (byId) => {
        for (const { id, st } of d.items) {
          const o = byId(id) as Anything | undefined;
          const q = st as unknown as Anything;
          if (!o) continue;
          o.x = d.ctr[0] + (st.x - d.ctr[0]) * f;
          o.y = d.ctr[1] + (st.y - d.ctr[1]) * f;
          if (st.type === 'bitmap') o.mmW = clamp(num(q.mmW) * f, 3, 800);
          else if (st.type === 'stitches') o.scale = clamp(num(q.scale) * f, 0.5, 2);
          else if (st.type === 'text') {
            o.size = clamp(num(q.size) * f, 3, 400);
            o._fit = 0;
            if (q.radius) o.radius = num(q.radius) * f;
            if (o.outline) o.outlineW = clamp(num(q.outlineW) * f, 0.5, 8);
          } else {
            o.w = clamp(num(q.w) * f, 2, 800);
            o.h = clamp(num(q.h) * f, 2, 800);
          }
        }
      });
    } else if (d.mode === 'scale') {
      d.moved = true;
      const st = d.item.st;
      const q = st as unknown as Anything;
      const f = Math.max(0.05, Math.hypot(x - st.x, y - st.y) / d.d0);
      this.edit(d.key, (byId) => {
        const o = byId(d.item.id) as Anything | undefined;
        if (!o) return;
        if (st.type === 'bitmap') o.mmW = clamp(num(q.mmW) * f, 5, 800);
        else if (st.type === 'stitches') o.scale = clamp(num(q.scale) * f, 0.5, 2);
        else if (st.type === 'text') {
          o.size = clamp(num(q.size) * f, 3, 400);
          o._fit = 0;
          if (q.radius) o.radius = num(q.radius) * f;
        } else {
          o.w = clamp(num(q.w) * f, 3, 800);
          o.h = clamp(num(q.h) * f, 3, 800);
        }
      });
    } else if (d.mode === 'rotate') {
      d.moved = true;
      const st = d.item.st;
      let a =
        ((st as { rot?: number }).rot ?? 0) +
        ((Math.atan2(y - st.y, x - st.x) - d.a0) * 180) / Math.PI;
      a = ((((a + 540) % 360) + 360) % 360) - 180;
      const rot = Math.round(snapAngle(a));
      this.edit(d.key, (byId) => {
        const o = byId(d.item.id) as Anything | undefined;
        if (o) o.rot = rot;
      });
    }
  }

  up(e: PtrEvent): void {
    const d = this.drag;
    if (d?.mode === 'pen' && d.pid === e.id) {
      const { actions, get } = this.deps;
      const v = this.deps.view();
      const pen = get().pen;
      if (pen.length >= 3 && d2(d.sp, toScreen(v, ...pen[0]!)) <= (handleRadius(v) * 1.2) ** 2) {
        actions.finishPen();
      } else {
        const [x, y] = toMM(v, d.sp[0], d.sp[1]);
        actions.addPenPoint(x, y);
      }
    }
    if (d?.mode === 'paint' && d.pid === e.id) d.stroke.commit();
    this.end(e);
  }

  cancel(e: PtrEvent): void {
    const d = this.drag;
    if (d?.mode === 'paint' && d.pid === e.id) d.stroke.abort();
    this.end(e);
  }

  /**
   * #30: the canvas lost this pointer's capture. After a pointerup or pointercancel that is the
   * normal tail and nothing is left to end; otherwise the up was lost, so treat it as a cancel and
   * the gesture (and the store's busy flag) never stays stuck.
   */
  lost(e: PtrEvent): void {
    const d = this.drag;
    if (this.touches.has(e.id) || (d && 'pid' in d && d.pid === e.id)) this.cancel(e);
  }

  private end(e: PtrEvent): void {
    this.touches.delete(e.id);
    const d = this.drag;
    if (d?.mode === 'pinch') {
      if (!this.touches.size) this.drag = null;
      return;
    }
    if (d?.mode === 'pan' && !d.moved && d.pid === e.id) {
      const s = this.deps.get();
      if (s.sel !== null) this.deps.actions.clearSel();
    }
    if (d && 'pid' in d && d.pid !== e.id) return; // a stray finger lifting: the drag carries on
    this.drag = null;
    this.began = false;
    this.guides = [];
  }

  /** Two fingers: zoom and move the view. Undo whatever the first finger had started. */
  private startPinch(): void {
    if (this.drag?.mode === 'paint') this.drag.stroke.abort();
    if (this.began) this.deps.actions.cancelLast(this.beganKey);
    this.began = false;
    this.guides = [];
    const v = this.deps.view();
    const [a, b] = [...this.touches.values()] as [Pt, Pt];
    const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    this.drag = {
      mode: 'pinch',
      d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1,
      z0: v.zoom,
      w0: [(mid[0] - v.ox) / v.s, (mid[1] - v.oy) / v.s],
    };
  }

  /** Mouse wheel (or trackpad pinch, with `ctrl`) zooms about the pointer. */
  wheel(sx: number, sy: number, deltaY: number, ctrl = false): void {
    const hoop = hoopById(this.deps.get().doc.hoop);
    this.deps.setView(
      zoomAt(this.deps.view(), hoop, sx, sy, Math.exp(-deltaY * (ctrl ? 0.01 : 0.0015))),
    );
  }
}

const num = (v: number | boolean | undefined): number => (typeof v === 'number' ? v : 0);
