// Ported from legacy/Embroidery-Maker.html history (undo / redo), snap, beginChange (the original MVP, GPL-3.0-or-later)
import type { DesignObject, HoopId } from '../doc/model';
import { cloneObjects } from '../doc/clone';

/** What undo covers: objects and hoop. Name and fabric are not in history (legacy snap()). */
export interface Snapshot {
  objects: DesignObject[];
  hoop: HoopId;
}

export interface History {
  /**
   * Start an undo step from `current`. With `owned`, the caller hands `current` over and never
   * changes it again, so it is kept as is rather than copied (the store's replaced doc, #25).
   */
  begin(current: Snapshot, key: string | null, now: number, owned?: boolean): void;
  undo(current: Snapshot): Snapshot | null;
  redo(current: Snapshot): Snapshot | null;
  /** Drop the newest undo entry and return it, leaving redo empty (legacy startPinch). With a
   * `key`, only when that entry was begun with the same key; otherwise nothing changes. */
  cancelLast(key?: string): Snapshot | null;
  clear(): void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

// A deep copy, except stitch data, which is frozen and shared (doc/clone).
const copy = (s: Snapshot): Snapshot => ({ objects: cloneObjects(s.objects), hoop: s.hoop });

export function createHistory(opts: { limit?: number; coalesceMs?: number } = {}): History {
  const limit = opts.limit ?? 80;
  const coalesceMs = opts.coalesceMs ?? 1500;
  let undoStack: Snapshot[] = [];
  /** The key each undo entry was begun with, in step with `undoStack`. */
  let undoKeys: (string | null)[] = [];
  let redoStack: Snapshot[] = [];
  let lastKey: string | null = null;
  let lastT = 0;

  return {
    begin(current, key, now, owned = false) {
      if (key && key === lastKey && now - lastT < coalesceMs) {
        lastT = now;
        return;
      }
      undoStack.push(owned ? current : copy(current));
      undoKeys.push(key || null);
      if (undoStack.length > limit) {
        undoStack.shift();
        undoKeys.shift();
      }
      redoStack = [];
      lastKey = key || null;
      lastT = now;
    },
    undo(current) {
      const prev = undoStack.pop();
      if (!prev) return null;
      undoKeys.pop();
      redoStack.push(copy(current));
      lastKey = null;
      return prev;
    },
    redo(current) {
      const next = redoStack.pop();
      if (!next) return null;
      undoStack.push(copy(current));
      undoKeys.push(null);
      lastKey = null;
      return next;
    },
    cancelLast(key) {
      if (key !== undefined && undoKeys[undoKeys.length - 1] !== key) return null;
      const prev = undoStack.pop();
      undoKeys.pop();
      redoStack = [];
      lastKey = null;
      return prev ?? null;
    },
    clear() {
      undoStack = [];
      undoKeys = [];
      redoStack = [];
      lastKey = null;
      lastT = 0;
    },
    get canUndo() {
      return undoStack.length > 0;
    },
    get canRedo() {
      return redoStack.length > 0;
    },
  };
}
