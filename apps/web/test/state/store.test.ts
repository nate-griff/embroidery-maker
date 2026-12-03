import { beforeEach, describe, expect, it } from 'vitest';
import { emptyDoc, type ShapeObject, type TextObject } from '../../src/doc/model';
import { initialState, resetEditor, useEditor } from '../../src/state/store';

const shape = (x = 0): Omit<ShapeObject, 'id'> => ({
  type: 'shape',
  x,
  y: 0,
  rot: 0,
  kind: 'circle',
  w: 20,
  h: 20,
  color: [1, 2, 3],
  filled: true,
  outline: false,
  outlineColor: [0, 0, 0],
  outlineW: 1.5,
});
const text = (): Omit<TextObject, 'id'> => ({
  type: 'text',
  x: 0,
  y: 0,
  rot: 0,
  text: 'Hi',
  font: 'fredoka',
  size: 10,
  color: [1, 2, 3],
  arch: 0,
  filled: true,
  outline: false,
  outlineColor: [0, 0, 0],
  outlineW: 1.5,
  shadow: false,
  shadowColor: [0, 0, 0],
});

const st = () => useEditor.getState();

beforeEach(() => {
  localStorage.clear();
  resetEditor();
});

describe('editor store', () => {
  it('addObject selects the new object and returns tool to select', () => {
    st().setTool('pen');
    const id = st().addObject(shape());
    expect(st().sel).toBe(id);
    expect(st().tool).toBe('select');
    expect(st().doc.objects).toHaveLength(1);
    expect(st().canUndo).toBe(true);
  });

  it('addObjects adds several as one undo step, selects them and returns to select', () => {
    st().addObject(shape(9));
    st().setTool('templates');
    const src = [text(), shape(1), shape(2)];
    const ids = st().addObjects(src);
    expect(ids).toHaveLength(3);
    expect(
      st()
        .doc.objects.map((o) => o.id)
        .slice(1),
    ).toEqual(ids);
    expect(st().selIds()).toEqual(ids);
    expect(st().tool).toBe('select');
    src[1]!.x = 99; // the design keeps its own copies
    expect(st().doc.objects[2]!.x).toBe(1);
    st().undo();
    expect(st().doc.objects).toHaveLength(1);
    expect(st().addObjects([])).toEqual([]);
    expect(st().doc.objects).toHaveLength(1);
  });

  it('the templates tool remembers its category and starts a template with fresh words', () => {
    expect(st().tplCat).toBe('mono');
    st().setTplCat('names');
    st().openTemplate('mono-classic');
    st().setTplVal('L', 'XYZ');
    expect(st().tplVals).toEqual({ L: 'XYZ' });
    st().openTemplate(null);
    expect(st().tplSel).toBeNull();
    st().openTemplate('mono-circle');
    expect(st().tplVals).toEqual({});
    expect(st().tplCat).toBe('names');
  });

  it('change + undo restores objects and hoop but not name', () => {
    st().addObject(shape());
    st().setName('Renamed');
    st().setHoop('small');
    st().change(null, (d) => {
      d.objects = [];
    });
    st().undo();
    expect(st().doc.objects).toHaveLength(1);
    expect(st().doc.hoop).toBe('small');
    expect(st().doc.name).toBe('Renamed');
    st().undo();
    expect(st().doc.hoop).toBe('medium');
    expect(st().doc.name).toBe('Renamed');
    st().redo();
    expect(st().doc.hoop).toBe('small');
  });

  it('undo drops a deleted selection', () => {
    const a = st().addObject(shape());
    st().addObject(text());
    st().setSel([a]);
    st().undo(); // removes the text object; a still exists
    expect(st().sel).toBe(a);
    st().undo(); // removes a
    expect(st().sel).toBeNull();
    expect(st().multi).toEqual([]);
  });

  it('newDesign is undoable', () => {
    st().addObject(shape());
    st().newDesign();
    expect(st().doc.objects).toHaveLength(0);
    st().undo();
    expect(st().doc.objects).toHaveLength(1);
  });

  it('setGrid persists', () => {
    st().setGrid(true);
    expect(st().grid).toBe(true);
    expect(localStorage.getItem('embroideryMaker.grid')).toBe('1');
    expect(initialState().grid).toBe(true);
    st().setGrid(false);
    expect(initialState().grid).toBe(false);
  });

  it('deleteSelected removes every multi-selected object in one undo step', () => {
    const a = st().addObject(shape(1));
    const b = st().addObject(shape(2));
    st().addObject(shape(3));
    st().setSel([a, b]);
    expect(st().multi).toEqual([a, b]);
    st().deleteSelected();
    expect(st().doc.objects).toHaveLength(1);
    expect(st().sel).toBeNull();
    st().undo();
    expect(st().doc.objects).toHaveLength(3);
  });

  it('setTool clears selection unless kept, and pen points when leaving pen', () => {
    const id = st().addObject(shape());
    st().setTool('pen', true);
    expect(st().sel).toBe(id);
    st().addPenPoint(1, 2);
    expect(st().pen).toEqual([[1, 2]]);
    st().setTool('brush');
    expect(st().pen).toEqual([]);
    expect(st().sel).toBeNull();
  });

  it('undo on a fresh store is a no-op', () => {
    st().undo();
    st().redo();
    expect(st().doc.objects).toHaveLength(0);
    expect(st().canUndo).toBe(false);
    expect(st().version).toBe(0);
  });

  it('two setHoop calls within 1500 ms give two undo steps', () => {
    st().setHoop('small');
    st().setHoop('oval');
    st().undo();
    expect(st().doc.hoop).toBe('small');
    st().undo();
    expect(st().doc.hoop).toBe('medium');
    expect(st().canUndo).toBe(false);
  });
});

describe('finishPen', () => {
  it('adds the pen drawing as a custom shape in the current colour and clears the pen', () => {
    resetEditor();
    st().setColor([7, 8, 9]);
    st().setTool('pen');
    for (const [x, y] of [
      [0, 0],
      [10, 0],
      [10, 10],
    ] as const)
      st().addPenPoint(x, y);
    st().finishPen();
    const o = st().doc.objects[0];
    expect(o).toMatchObject({ type: 'shape', kind: 'custom', smooth: true, color: [7, 8, 9] });
    expect(st().pen).toEqual([]);
    expect(st().sel).toBe(o?.id);
  });

  it('does nothing with fewer than 3 points', () => {
    resetEditor();
    st().setTool('pen');
    st().addPenPoint(0, 0);
    st().addPenPoint(5, 5);
    st().finishPen();
    expect(st().doc.objects).toHaveLength(0);
    expect(st().pen).toHaveLength(2);
  });

  it('undoPenPoint drops the last point and cancelPen clears them and returns to shape', () => {
    resetEditor();
    st().setTool('pen');
    st().addPenPoint(0, 0);
    st().addPenPoint(5, 5);
    st().undoPenPoint();
    expect(st().pen).toEqual([[0, 0]]);
    st().undoPenPoint();
    st().undoPenPoint();
    expect(st().pen).toEqual([]);
    st().addPenPoint(1, 1);
    st().cancelPen();
    expect(st().pen).toEqual([]);
    expect(st().tool).toBe('shape');
  });

  it('clearPen empties the points without leaving the pen tool', () => {
    resetEditor();
    st().setTool('pen');
    st().addPenPoint(1, 1);
    st().clearPen();
    expect(st().pen).toEqual([]);
    expect(st().tool).toBe('pen');
  });

  it('mutate changes the doc without a history step', () => {
    const id = st().addObject(shape());
    st().change('k', (d) => void (d.objects[0]!.x = 5));
    st().mutate((d) => void (d.objects[0]!.x = 9));
    expect(st().doc.objects[0]!.x).toBe(9);
    st().undo();
    expect(st().doc.objects[0]!.x).toBe(0);
    expect(st().doc.objects[0]!.id).toBe(id);
  });

  it('cancelLast restores the last step and leaves nothing to redo', () => {
    st().addObject(shape());
    st().change('k', (d) => void (d.objects[0]!.x = 5));
    st().undo();
    st().change('k2', (d) => void (d.objects[0]!.x = 7));
    st().cancelLast();
    expect(st().doc.objects[0]!.x).toBe(0);
    expect(st().canRedo).toBe(false);
  });
});

describe('busy (a drag in progress)', () => {
  it('undo and redo do nothing while busy, and work again afterwards', () => {
    st().addObject(shape());
    st().change('k', (d) => void (d.objects[0]!.x = 5));
    st().setBusy(true);
    st().undo();
    expect(st().doc.objects[0]!.x).toBe(5);
    st().setBusy(false);
    st().undo();
    expect(st().doc.objects[0]!.x).toBe(0);
    st().setBusy(true);
    st().redo();
    expect(st().doc.objects[0]!.x).toBe(0);
    st().setBusy(false);
    st().redo();
    expect(st().doc.objects[0]!.x).toBe(5);
  });

  it('cancelLast with a key leaves an unrelated step and the redo stack alone', () => {
    st().addObject(shape());
    st().change('earlier', (d) => void (d.objects[0]!.x = 5));
    st().undo();
    st().change('mine', (d) => void (d.objects[0]!.x = 8));
    st().change('someone-else', (d) => void (d.objects[0]!.x = 9));
    st().cancelLast('mine');
    expect(st().doc.objects[0]!.x).toBe(9);
    expect(st().canUndo).toBe(true);
  });
});

describe('newDesign keeps the hoop and fabric', () => {
  it('clears objects, name and selection only', () => {
    st().setHoop('oval');
    st().setFabric('knit');
    st().setName('Cat');
    const id = st().addObject(shape());
    expect(st().sel).toBe(id);
    st().newDesign();
    expect(st().doc.hoop).toBe('oval');
    expect(st().doc.fabric).toBe('knit');
    expect(st().doc.name).toBe(emptyDoc().name);
    expect(st().doc.objects).toEqual([]);
    expect(st().sel).toBeNull();
    st().undo();
    expect(st().doc.objects).toHaveLength(1);
  });
});

describe('duplicateSelected', () => {
  it('copies one object 8 mm down-right and selects the copy', () => {
    const id = st().addObject(shape(5));
    st().duplicateSelected();
    const [a, b] = st().doc.objects;
    expect(a!.id).toBe(id);
    expect(b).toMatchObject({ type: 'shape', x: 13, y: 8 });
    expect(st().sel).toBe(b!.id);
  });

  it('copies a multi-selection in one undo step and selects the copies', () => {
    const a = st().addObject(shape(0));
    const b = st().addObject(shape(20));
    st().setSel([a, b]);
    st().duplicateSelected();
    expect(st().doc.objects).toHaveLength(4);
    expect(st().multi).toHaveLength(2);
    expect(st().multi).not.toContain(a);
    st().undo();
    expect(st().doc.objects).toHaveLength(2);
  });
});

describe('loadDoc and picture sources (I1)', () => {
  it('forgets a wizard source whose id an opened doc reuses', async () => {
    const { hasSource, setSource, clearSources } = await import('../../src/state/pictureSources');
    const { bitmapObj } = await import('../canvas/bitmapObj');
    clearSources();
    setSource(1, {} as never);
    setSource(77, {} as never);
    st().loadDoc(
      { ...emptyDoc(), objects: [bitmapObj(2, 2, [0, 0, 1, 1], { id: 1 })] },
      { history: true },
    );
    expect(hasSource(1)).toBe(false);
    expect(hasSource(77)).toBe(false);
    clearSources();
  });
});
