// Ported from legacy/Embroidery-Maker.html applyColor, panel click handlers (center, flip, front, back, align, layers) (the original MVP, GPL-3.0-or-later)
import { aabb, unionBox } from '../canvas/geometry';
import { canvasMeasurer } from '../canvas/textLayout';
import type { DesignObject, RGB } from '../doc/model';
import { useEditor } from '../state/store';
import { strings } from '../strings';

const st = () => useEditor.getState();

/** Edit one object in a single history step; the same `key` within 1500 ms joins one undo step. */
export function editObject<T extends DesignObject = DesignObject>(
  key: string | null,
  id: number,
  fn: (o: T) => void,
): void {
  st().change(key, (doc) => {
    const o = doc.objects.find((q) => q.id === id);
    if (o) fn(o as T);
  });
}

export function setShapeCat(cat: string): void {
  useEditor.setState({ shapeCat: cat });
}

export type ColorSlot = 'main' | 'outline' | 'shadow';

/**
 * A colour pick from a palette (legacy applyColor). A swatch click is its own undo step; dragging
 * the custom picker coalesces under one key per slot and object.
 */
export function applyColor(slot: ColorSlot, rgb: RGB, fromPicker: boolean): void {
  const s = st();
  const o = s.sel !== null ? s.doc.objects.find((q) => q.id === s.sel) : undefined;
  const key = fromPicker ? 'color-' + slot + (o ? o.id : '') : null;
  if (slot === 'main') {
    s.setColor(rgb);
    // Only words and shapes have a main colour: a picture or an embroidery file (recoloured by
    // its own colour chips) never gets a stray `color` key, so the pick doesn't replan them (#80).
    const coloured = o?.type === 'shape' || (o?.type === 'text' && o.filled !== false);
    if (o && coloured && s.tool === 'select') {
      editObject(key, o.id, (q: DesignObject) => {
        (q as { color: RGB }).color = rgb;
        if (q.type === 'shape') (q as { filled: boolean }).filled = true;
      });
    }
  } else if (o) {
    editObject(key, o.id, (q: DesignObject) => {
      (q as unknown as Record<string, unknown>)[
        slot === 'outline' ? 'outlineColor' : 'shadowColor'
      ] = rgb;
    });
  }
}

const boxOf = (o: DesignObject) => aabb(o, canvasMeasurer());

export function centerOnHoop(id: number): void {
  const o = st().doc.objects.find((q) => q.id === id);
  if (!o) return;
  const b = boxOf(o);
  editObject(null, id, (q) => {
    q.x -= (b[0] + b[2]) / 2;
    q.y -= (b[1] + b[3]) / 2;
  });
}

export function centerLeftRight(id: number): void {
  const o = st().doc.objects.find((q) => q.id === id);
  if (!o) return;
  const b = boxOf(o);
  editObject(null, id, (q) => {
    q.x -= (b[0] + b[2]) / 2;
  });
}

export function flip(id: number): void {
  editObject(null, id, (q) => {
    (q as { flip?: boolean }).flip = !(q as { flip?: boolean }).flip;
  });
}

/** Send picked objects to the front or back, keeping their picked order (legacy front/back, gfront/gback). */
export function reorder(ids: number[], where: 'front' | 'back'): void {
  st().change(null, (doc) => {
    const list = ids
      .map((id) => doc.objects.find((q) => q.id === id))
      .filter((q): q is DesignObject => !!q);
    const rest = doc.objects.filter((q) => !list.includes(q));
    doc.objects = where === 'front' ? [...rest, ...list] : [...list, ...rest];
  });
  st().showToast(where === 'front' ? strings.acts.toFront : strings.acts.toBack);
}

/** Move one layer a step toward the front (up) or back (down). */
export function moveLayer(id: number, dir: 'up' | 'down'): void {
  const objs = st().doc.objects;
  const i = objs.findIndex((q) => q.id === id);
  const j = dir === 'up' ? i + 1 : i - 1;
  if (i < 0 || j < 0 || j >= objs.length) return;
  st().change(null, (doc) => {
    const [q] = doc.objects.splice(i, 1);
    doc.objects.splice(j, 0, q!);
  });
}

export function toggleFlag(id: number, flag: 'hidden' | 'locked'): void {
  editObject(null, id, (q) => {
    const r = q as unknown as Record<string, unknown>;
    r[flag] = !r[flag];
  });
}

export type AlignKind = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

export function align(kind: AlignKind): void {
  const list = st().selList();
  const G = unionBox(list, canvasMeasurer());
  const moves = new Map(
    list.map((q) => {
      const b = boxOf(q);
      let dx = 0,
        dy = 0;
      if (kind === 'left') dx = G[0] - b[0];
      if (kind === 'right') dx = G[2] - b[2];
      if (kind === 'hcenter') dx = (G[0] + G[2]) / 2 - (b[0] + b[2]) / 2;
      if (kind === 'top') dy = G[1] - b[1];
      if (kind === 'bottom') dy = G[3] - b[3];
      if (kind === 'vcenter') dy = (G[1] + G[3]) / 2 - (b[1] + b[3]) / 2;
      return [q.id, [dx, dy]] as const;
    }),
  );
  st().change(null, (doc) => {
    for (const q of doc.objects) {
      const m = moves.get(q.id);
      if (m) {
        q.x += m[0];
        q.y += m[1];
      }
    }
  });
}

export function centerGroup(): void {
  const list = st().selList();
  const G = unionBox(list, canvasMeasurer());
  const dx = -(G[0] + G[2]) / 2,
    dy = -(G[1] + G[3]) / 2;
  const ids = new Set(list.map((q) => q.id));
  st().change(null, (doc) => {
    for (const q of doc.objects)
      if (ids.has(q.id)) {
        q.x += dx;
        q.y += dy;
      }
  });
}
