// Ported from legacy/Embroidery-Maker.html history (undo / redo), snap, beginChange (the original MVP, GPL-3.0-or-later)
import type { DesignObject, HoopId } from '../doc/model';

/** What undo covers: objects and hoop. Name and fabric are not in history (legacy snap()). */
export interface Snapshot {
  objects: DesignObject[];
  hoop: HoopId;
}

export interface History {
  begin(current: Snapshot, key: string | null, now: number): void;
  undo(current: Snapshot): Snapshot | null;
  redo(current: Snapshot): Snapshot | null;
  /** Drop the newest undo entry and return it, leaving redo empty (legacy startPinch). */
  cancelLast(): Snapshot | null;
  clear(): void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

const copy = (s: Snapshot): Snapshot => ({ objects: structuredClone(s.objects), hoop: s.hoop });

export function createHistory(opts: { limit?: number; coalesceMs?: number } = {}): History {
  const limit = opts.limit ?? 80;
  const coalesceMs = opts.coalesceMs ?? 1500;
  let undoStack: Snapshot[] = [];
  let redoStack: Snapshot[] = [];
  let lastKey: string | null = null;
  let lastT = 0;

  return {
    begin(current, key, now) {
      if (key && key === lastKey && now - lastT < coalesceMs) {
        lastT = now;
        return;
      }
      undoStack.push(copy(current));
      if (undoStack.length > limit) undoStack.shift();
      redoStack = [];
      lastKey = key || null;
      lastT = now;
    },
    undo(current) {
      const prev = undoStack.pop();
      if (!prev) return null;
      redoStack.push(copy(current));
      lastKey = null;
      return prev;
    },
    redo(current) {
      const next = redoStack.pop();
      if (!next) return null;
      undoStack.push(copy(current));
      lastKey = null;
      return next;
    },
    cancelLast() {
      const prev = undoStack.pop();
      redoStack = [];
      lastKey = null;
      return prev ?? null;
    },
    clear() {
      undoStack = [];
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
