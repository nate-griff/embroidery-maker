import { describe, expect, it } from 'vitest';
import type { DesignObject } from '../../src/doc/model';
import { createHistory, type Snapshot } from '../../src/state/history';

const snap = (n: number): Snapshot => ({
  objects: [{ id: n, type: 'shape', x: n, y: 0 } as unknown as DesignObject],
  hoop: 'medium',
});

describe('history', () => {
  it('coalesces the same key within 1500 ms', () => {
    const h = createHistory();
    h.begin(snap(1), 'move1', 0);
    h.begin(snap(2), 'move1', 1499);
    expect(h.undo(snap(3))?.objects[0]?.id).toBe(1);
    expect(h.canUndo).toBe(false);

    const g = createHistory();
    g.begin(snap(1), 'move1', 0);
    g.begin(snap(2), 'move1', 1499);
    g.begin(snap(3), 'move1', 3100);
    expect(g.undo(snap(4))?.objects[0]?.id).toBe(3);
    expect(g.undo(snap(3))?.objects[0]?.id).toBe(1);
    expect(g.canUndo).toBe(false);
  });

  it('does not coalesce null keys', () => {
    const h = createHistory();
    h.begin(snap(1), null, 0);
    h.begin(snap(2), null, 1);
    expect(h.undo(snap(3))?.objects[0]?.id).toBe(2);
    expect(h.undo(snap(2))?.objects[0]?.id).toBe(1);
  });

  it('caps at 80', () => {
    const h = createHistory();
    for (let i = 0; i < 100; i++) h.begin(snap(i), null, i);
    let n = 0;
    while (h.undo(snap(0))) n++;
    expect(n).toBe(80);
  });

  it('begin clears redo', () => {
    const h = createHistory();
    h.begin(snap(1), null, 0);
    h.undo(snap(2));
    expect(h.canRedo).toBe(true);
    h.begin(snap(3), null, 10);
    expect(h.canRedo).toBe(false);
  });

  it('undo then redo restores both snapshots exactly', () => {
    const h = createHistory();
    h.begin(snap(1), null, 0);
    expect(h.undo(snap(2))).toEqual(snap(1));
    expect(h.redo(snap(1))).toEqual(snap(2));
    expect(h.canUndo).toBe(true);
    expect(h.canRedo).toBe(false);
  });

  it('snapshots are isolated', () => {
    const h = createHistory();
    const objects: DesignObject[] = [
      { id: 1, type: 'shape', x: 5, y: 0 } as unknown as DesignObject,
    ];
    h.begin({ objects, hoop: 'medium' }, null, 0);
    objects[0]!.x = 99;
    expect(h.undo(snap(2))?.objects[0]?.x).toBe(5);
  });

  it('cancelLast pops the newest entry, clears redo and resets the coalesce key', () => {
    const h = createHistory();
    h.begin(snap(1), 'a', 0);
    h.begin(snap(2), null, 10);
    h.undo(snap(3)); // puts something on redo
    h.begin(snap(2), 'k', 20);
    expect(h.cancelLast()?.objects[0]?.id).toBe(2);
    expect(h.canRedo).toBe(false);
    h.begin(snap(2), 'k', 30); // key was reset: a new step, not a coalesce
    expect(h.undo(snap(9))?.objects[0]?.id).toBe(2);
    expect(h.undo(snap(2))?.objects[0]?.id).toBe(1);
    expect(h.cancelLast()).toBeNull();
  });

  it('cancelLast with a key pops only an entry begun with that key', () => {
    const h = createHistory();
    h.begin(snap(1), 'drag1', 0);
    h.begin(snap(2), 'other', 10);
    h.undo(snap(3)); // redo now holds a step
    expect(h.cancelLast('drag1')?.objects[0]?.id).toBe(1);
    h.begin(snap(5), 'x', 20);
    h.begin(snap(6), 'drag2', 30);
    h.undo(snap(7)); // pops drag2's entry; redo holds a step
    expect(h.canRedo).toBe(true);
    expect(h.cancelLast('drag2')).toBeNull(); // top entry is now x's
    expect(h.canRedo).toBe(true); // and redo is untouched
    expect(h.canUndo).toBe(true);
    expect(h.cancelLast('drag9')).toBeNull();
  });

  it('an entry made by redo carries no key', () => {
    const h = createHistory();
    h.begin(snap(1), 'k', 0);
    h.undo(snap(2));
    h.redo(snap(1));
    expect(h.cancelLast('k')).toBeNull();
  });
});
