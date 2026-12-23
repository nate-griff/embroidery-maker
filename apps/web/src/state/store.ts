// Ported from legacy/Embroidery-Maker.html S, selection helpers, addObject, setTool, deleteSelected, New (the original MVP, GPL-3.0-or-later)
import { create } from 'zustand';
import {
  emptyDoc,
  type BitmapObject,
  type DesignObject,
  type FabricId,
  type HoopId,
  type LocalDesignDoc,
  type RGB,
  type ShapeObject,
  type StitchesObject,
  type TextObject,
} from '../doc/model';
import { finishPen } from '../canvas/objects';
import type { TplCat } from '../templates/helpers';
import { strings } from '../strings';
import { createHistory, type Snapshot } from './history';
import { clearSources } from './pictureSources';
import { startWizard } from './wizardState';
import { cloneDoc, cloneObjects } from '../doc/clone';

/** What the board can add: an object without its id. */
type NewObject =
  | Omit<TextObject, 'id'>
  | Omit<ShapeObject, 'id'>
  | Omit<StitchesObject, 'id'>
  | Omit<BitmapObject, 'id'>;

export type ToolId =
  | 'select'
  | 'picture'
  | 'trace'
  | 'text'
  | 'shape'
  | 'pen'
  | 'brush'
  | 'eraser'
  | 'templates'
  | 'layers'
  | 'bucket';

export interface EditorState {
  doc: LocalDesignDoc;
  sel: number | null;
  multi: number[];
  tool: ToolId;
  color: RGB;
  shapeCat: string;
  pen: [number, number][];
  penSmooth: boolean;
  /** The Brush's size in mm across (legacy S.brush). */
  brush: number;
  /** The Eraser's size in mm across (legacy S.eraser). */
  eraser: number;
  /** What the Paint bucket does (legacy S.bucketMode). */
  bucketMode: 'fill' | 'erase';
  /** The Drawing the Brush is painting into this session, null until its first stroke (legacy S.drawId). */
  drawId: number | null;
  grid: boolean;
  canUndo: boolean;
  canRedo: boolean;
  version: number;
  toast: { id: number; text: string } | null;
  saveFailed: boolean;
  /** A drag, scale, rotate or pinch is in progress: undo and redo stand down. */
  busy: boolean;
  /** The screen open over the editor, if any. */
  modal: ModalId | null;
  /** The templates tool: the category shown, the template open (null = the list) and its words. */
  tplCat: TplCat;
  tplSel: string | null;
  tplVals: Record<string, string>;
}

export type ModalId = 'export' | 'machine' | 'fonts' | 'tune' | 'picture';

export interface EditorActions {
  change(key: string | null, recipe: (doc: LocalDesignDoc) => void): void;
  /** Apply a recipe to the doc without touching history (the rest of a drag after `change`). */
  mutate(recipe: (doc: LocalDesignDoc) => void): void;
  /** Discard the newest history step and restore it, with no redo (legacy startPinch). With a
   * `key`, only when that step is the one the gesture began. */
  cancelLast(key?: string): void;
  addObject(o: NewObject): number;
  /** Add several objects as one undo step, select them and go back to Select (legacy addTemplateObjects). */
  addObjects(list: NewObject[]): number[];
  setSel(ids: number[]): void;
  clearSel(): void;
  selIds(): number[];
  selList(): DesignObject[];
  deleteSelected(): void;
  /** Copy the selected objects, offset 8 mm, and select the copies (legacy dup and gdup). */
  duplicateSelected(): void;
  /** Undo and redo do nothing while a drag is in progress (`busy`). */
  undo(): void;
  redo(): void;
  setBusy(busy: boolean): void;
  setTool(t: ToolId, keepSel?: boolean): void;
  setColor(c: RGB): void;
  setName(name: string): void;
  setHoop(id: HoopId): void;
  setFabric(id: FabricId): void;
  newDesign(): void;
  loadDoc(doc: LocalDesignDoc, opts?: { history?: boolean }): void;
  showToast(text: string): void;
  setGrid(on: boolean): void;
  setSaveFailed(b: boolean): void;
  addPenPoint(x: number, y: number): void;
  /** Drop the newest pen point (legacy penundo). */
  undoPenPoint(): void;
  /** Clear the pen points but stay on the pen tool (legacy Escape). */
  clearPen(): void;
  /** Clear the pen points and go back to the shape tool (legacy pencancel). */
  cancelPen(): void;
  setPenSmooth(on: boolean): void;
  setBrush(mm: number): void;
  setEraser(mm: number): void;
  setBucketMode(m: 'fill' | 'erase'): void;
  /**
   * Add the Brush's Drawing as the first step of a stroke, without selecting it or leaving the
   * tool. It becomes this session's drawing (R9). The rest of the stroke is `mutate`.
   */
  beginDrawing(key: string, o: Omit<BitmapObject, 'id'>): number;
  finishPen(): void;
  openModal(id: ModalId): void;
  closeModal(): void;
  setTplCat(cat: TplCat): void;
  /** Open a template (its words start fresh), or go back to the list with null. */
  openTemplate(id: string | null): void;
  setTplVal(k: string, v: string): void;
}

const GRID_KEY = 'embroideryMaker.grid';

function readGrid(): boolean {
  try {
    return localStorage.getItem(GRID_KEY) === '1';
  } catch {
    return false;
  }
}

export function initialState(): EditorState {
  return {
    doc: emptyDoc(),
    sel: null,
    multi: [],
    tool: 'select',
    color: [200, 30, 40],
    shapeCat: 'basic',
    pen: [],
    penSmooth: true,
    brush: 5,
    eraser: 8,
    bucketMode: 'fill',
    drawId: null,
    grid: readGrid(),
    canUndo: false,
    canRedo: false,
    version: 0,
    toast: null,
    saveFailed: false,
    busy: false,
    modal: null,
    tplCat: 'mono',
    tplSel: null,
    tplVals: {},
  };
}

const history = createHistory();
let nextId = 1;
let toastId = 0;

const snapOf = (doc: LocalDesignDoc): Snapshot => ({ objects: doc.objects, hoop: doc.hoop });

function bumpNextId(objects: DesignObject[]): void {
  for (const o of objects) if (o.id >= nextId) nextId = o.id + 1;
}

/** Selection fields for a list of ids, keeping only ids that exist (legacy setSel). */
function selFor(objects: DesignObject[], ids: number[]): Pick<EditorState, 'sel' | 'multi'> {
  const kept = ids.filter((id) => objects.some((o) => o.id === id));
  if (kept.length > 1) return { sel: null, multi: kept };
  return { sel: kept[0] ?? null, multi: [] };
}

const idsOf = (s: Pick<EditorState, 'sel' | 'multi'>): number[] =>
  s.multi.length ? s.multi : s.sel !== null ? [s.sel] : [];

/** Reset the store, its history and the id counter (tests, and any hard reset). */
export function resetEditor(): void {
  history.clear();
  nextId = 1;
  toastId = 0;
  useEditor.setState(initialState());
}

export const useEditor = create<EditorState & EditorActions>()((set, get) => {
  const flags = () => ({ canUndo: history.canUndo, canRedo: history.canRedo });

  const applySnapshot = (snap: Snapshot) => {
    const s = get();
    const doc = { ...s.doc, objects: snap.objects, hoop: snap.hoop };
    set({
      doc,
      ...selFor(doc.objects, idsOf(s)),
      ...flags(),
      version: s.version + 1,
    });
  };

  /**
   * One undoable change in one `set`: the recipe runs on a copy first, so a recipe that throws
   * leaves no empty undo step (#25). The doc it replaces is never changed again, so the history
   * keeps it as is instead of copying it a second time. `then` adds fields (a selection) to the
   * same update.
   */
  const commit = (
    key: string | null,
    recipe: (doc: LocalDesignDoc) => void,
    then?: (doc: LocalDesignDoc) => Partial<EditorState>,
  ): void => {
    const s = get();
    const doc = cloneDoc(s.doc);
    recipe(doc);
    history.begin(snapOf(s.doc), key, Date.now(), true);
    bumpNextId(doc.objects);
    set({ doc, ...flags(), version: s.version + 1, ...then?.(doc) });
  };

  return {
    ...initialState(),

    change(key, recipe) {
      commit(key, recipe);
    },

    mutate(recipe) {
      const s = get();
      const doc = cloneDoc(s.doc);
      recipe(doc);
      set({ doc, version: s.version + 1 });
    },

    cancelLast(key) {
      const snap = history.cancelLast(key);
      if (snap) applySnapshot(snap);
    },

    addObject(o) {
      const id = nextId++;
      commit(
        null,
        (doc) => {
          doc.objects.push({ ...o, id } as DesignObject);
        },
        (doc) => ({ ...selFor(doc.objects, [id]), tool: 'select', pen: [] }),
      );
      return id;
    },

    addObjects(list) {
      if (!list.length) return [];
      const ids = list.map(() => nextId++);
      commit(
        null,
        (doc) =>
          list.forEach((o, i) =>
            doc.objects.push({
              ...cloneObjects([o as DesignObject])[0]!,
              id: ids[i]!,
            } as DesignObject),
          ),
        (doc) => ({ ...selFor(doc.objects, ids), tool: 'select', pen: [] }),
      );
      return ids;
    },

    setSel(ids) {
      set(selFor(get().doc.objects, ids));
    },
    clearSel() {
      set({ sel: null, multi: [] });
    },
    selIds() {
      return idsOf(get());
    },
    selList() {
      const { doc } = get();
      return idsOf(get())
        .map((id) => doc.objects.find((o) => o.id === id))
        .filter((o): o is DesignObject => !!o);
    },

    deleteSelected() {
      const ids = idsOf(get());
      if (!get().selList().length) return;
      commit(
        null,
        (doc) => {
          doc.objects = doc.objects.filter((o) => !ids.includes(o.id));
        },
        () => ({ sel: null, multi: [] }),
      );
    },

    duplicateSelected() {
      const list = get().selList();
      if (!list.length) return;
      const ids = list.map(() => nextId++);
      commit(
        null,
        (doc) =>
          list.forEach((q, i) => {
            doc.objects.push({ ...cloneObjects([q])[0]!, id: ids[i]!, x: q.x + 8, y: q.y + 8 });
          }),
        (doc) => selFor(doc.objects, ids),
      );
    },

    undo() {
      if (get().busy) return;
      const snap = history.undo(snapOf(get().doc));
      if (snap) applySnapshot(snap);
    },
    redo() {
      if (get().busy) return;
      const snap = history.redo(snapOf(get().doc));
      if (snap) applySnapshot(snap);
    },

    setBusy(busy) {
      if (get().busy !== busy) set({ busy });
    },

    setTool(t, keepSel) {
      // Legacy setTool: Add picture and Trace open the wizard and leave the current tool as it was.
      if (t === 'picture' || t === 'trace') {
        startWizard(t === 'trace' ? 'trace' : 'add');
        get().openModal('picture');
        return;
      }
      const patch: Partial<EditorState> = { tool: t };
      if (!keepSel && t !== 'select' && t !== 'layers') {
        patch.sel = null;
        patch.multi = [];
      }
      if (t !== 'pen') patch.pen = [];
      // Choosing Brush starts a new Drawing (R9).
      if (t === 'brush' && get().tool !== 'brush') patch.drawId = null;
      set(patch);
    },

    setColor(c) {
      set({ color: c });
    },
    setName(name) {
      set((s) => ({ doc: { ...s.doc, name }, version: s.version + 1 }));
    },
    setHoop(id) {
      get().change(null, (doc) => {
        doc.hoop = id;
      });
    },
    setFabric(id) {
      set((s) => ({ doc: { ...s.doc, fabric: id }, version: s.version + 1 }));
      get().showToast(strings.design.fabricToast(strings.fabrics[id]));
    },

    newDesign() {
      const s = get();
      history.begin(snapOf(s.doc), null, Date.now());
      // Legacy New keeps the hoop and fabric; it clears the objects, the name and the selection.
      set({
        doc: { ...s.doc, name: emptyDoc().name, objects: [] },
        sel: null,
        multi: [],
        tool: 'select',
        pen: [],
        drawId: null,
        ...flags(),
        version: s.version + 1,
      });
    },

    loadDoc(input, opts) {
      const s = get();
      // a copy, so the caller's object can't change the board's doc behind the store (#25)
      const doc = cloneDoc(input);
      if (opts?.history) history.begin(snapOf(s.doc), null, Date.now(), true);
      else history.clear();
      bumpNextId(doc.objects);
      // a file's ids come from its own session, so they may match pictures made here: a design
      // opened from a file has no originals to edit (R7)
      clearSources();
      set({ doc, sel: null, multi: [], pen: [], drawId: null, ...flags(), version: s.version + 1 });
    },

    showToast(text) {
      set({ toast: { id: ++toastId, text } });
    },
    setGrid(on) {
      try {
        localStorage.setItem(GRID_KEY, on ? '1' : '0');
      } catch {
        /* storage unavailable: the setting just won't persist */
      }
      set({ grid: on });
    },
    setSaveFailed(b) {
      set({ saveFailed: b });
    },

    addPenPoint(x, y) {
      set((s) => ({ pen: [...s.pen, [x, y]] }));
    },
    undoPenPoint() {
      set((s) => ({ pen: s.pen.slice(0, -1) }));
    },
    clearPen() {
      set({ pen: [] });
    },
    cancelPen() {
      set({ pen: [] });
      get().setTool('shape');
    },
    setPenSmooth(on) {
      set({ penSmooth: on });
    },
    setBrush(mm) {
      set({ brush: mm });
    },
    setEraser(mm) {
      set({ eraser: mm });
    },
    setBucketMode(m) {
      set({ bucketMode: m });
    },
    beginDrawing(key, o) {
      const id = nextId++;
      get().change(key, (doc) => {
        doc.objects.push({ ...o, id } as DesignObject);
      });
      set({ drawId: id });
      return id;
    },
    finishPen() {
      const { pen, penSmooth, color } = get();
      const o = finishPen(pen, penSmooth, color);
      if (o) get().addObject(o); // addObject also clears the pen
    },
    openModal(id) {
      set({ modal: id });
    },
    closeModal() {
      set({ modal: null });
    },
    setTplCat(cat) {
      set({ tplCat: cat });
    },
    openTemplate(id) {
      set(id === null ? { tplSel: null } : { tplSel: id, tplVals: {} });
    },
    setTplVal(k, v) {
      set((s) => ({ tplVals: { ...s.tplVals, [k]: v } }));
    },
  };
});
