import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeEmbroidery } from '@em/engine';
import { parseDesign, serializeDesign } from '../../src/doc/file';
import { emptyDoc } from '../../src/doc/model';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';
import { TopBar } from '../../src/components/TopBar';
import { useWizard } from '../../src/state/wizard';

const shape = {
  type: 'shape' as const,
  x: 0,
  y: 0,
  rot: 0,
  flip: false,
  kind: 'heart',
  w: 40,
  h: 36,
  color: [1, 2, 3] as [number, number, number],
  filled: true,
  outline: false,
  outlineColor: [20, 20, 20] as [number, number, number],
  outlineW: 2,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
beforeEach(() => resetEditor());

// happy-dom has no window.confirm.
const stubConfirm = (answer: boolean) => {
  const fn = vi.fn(() => answer);
  vi.stubGlobal('confirm', fn);
  return fn;
};
const fileInput = (c: HTMLElement) => c.querySelector('input[type="file"]') as HTMLInputElement;
const upload = (c: HTMLElement, text: string, name = 'd.json') => {
  const f = new File([text], name, { type: 'application/json' });
  fireEvent.change(fileInput(c), { target: { files: [f] } });
};

describe('TopBar', () => {
  it('renders the brand, name input and primary button', () => {
    const { container } = render(<TopBar />);
    expect(screen.getByText(strings.top.brand)).toHaveClass('brand');
    expect(screen.getByLabelText(strings.top.nameLabel)).toHaveValue(strings.defaultName);
    const exp = container.querySelector('#exportBtn');
    expect(exp).toBeEnabled();
    expect(exp).not.toHaveAttribute('title');
    expect(exp?.querySelector('.lbl.long')).toHaveTextContent(strings.top.export);
    expect(exp?.querySelector('.lbl.short')).toHaveTextContent(strings.top.exportShort);
    const accept = fileInput(container).getAttribute('accept') ?? '';
    for (const e of ['.json', '.exp', '.dst', '.pes', '.jef', '.vp3', '.xxx']) {
      expect(accept.split(',')).toContain(e);
    }
  });

  it('Make embroidery file opens the export screen for a design with something in it', () => {
    const { container } = render(<TopBar />);
    act(() => useEditor.getState().addObject(shape));
    fireEvent.click(container.querySelector('#exportBtn')!);
    expect(useEditor.getState().modal).toBe('export');
  });

  it('Make embroidery file on an empty design toasts and stays closed', () => {
    const { container } = render(<TopBar />);
    fireEvent.click(container.querySelector('#exportBtn')!);
    expect(useEditor.getState().modal).toBeNull();
    expect(useEditor.getState().toast?.text).toBe(strings.exp.nothing);
  });

  it('typing in the name input sets doc.name', () => {
    render(<TopBar />);
    fireEvent.change(screen.getByLabelText(strings.top.nameLabel), { target: { value: 'Cat' } });
    expect(useEditor.getState().doc.name).toBe('Cat');
  });

  it('Undo and Redo follow the history', () => {
    render(<TopBar />);
    const undo = screen.getByTitle(strings.top.undoTitle);
    const redo = screen.getByTitle(strings.top.redoTitle);
    expect(undo).toBeDisabled();
    expect(redo).toBeDisabled();
    act(() => void useEditor.getState().addObject(shape));
    expect(undo).toBeEnabled();
    fireEvent.click(undo);
    expect(useEditor.getState().doc.objects).toHaveLength(0);
    expect(redo).toBeEnabled();
    fireEvent.click(redo);
    expect(useEditor.getState().doc.objects).toHaveLength(1);
  });

  it('Undo and Redo are disabled and inert while a drag is in progress', () => {
    render(<TopBar />);
    const undo = screen.getByTitle(strings.top.undoTitle);
    act(() => void useEditor.getState().addObject(shape));
    expect(undo).toBeEnabled();
    act(() => useEditor.getState().setBusy(true));
    expect(undo).toBeDisabled();
    fireEvent.click(undo);
    expect(useEditor.getState().doc.objects).toHaveLength(1);
    act(() => useEditor.getState().setBusy(false));
    expect(undo).toBeEnabled();
  });

  it('New asks first when the design has objects', () => {
    const confirm = stubConfirm(false);
    render(<TopBar />);
    act(() => void useEditor.getState().addObject(shape));
    fireEvent.click(screen.getByRole('button', { name: strings.top.new }));
    expect(confirm).toHaveBeenCalledWith(strings.top.newConfirm);
    expect(useEditor.getState().doc.objects).toHaveLength(1);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: strings.top.new }));
    expect(useEditor.getState().doc.objects).toHaveLength(0);
  });

  it('New on an empty design does not ask', () => {
    const confirm = stubConfirm(true);
    render(<TopBar />);
    fireEvent.click(screen.getByRole('button', { name: strings.top.new }));
    expect(confirm).not.toHaveBeenCalled();
  });

  it('Save downloads the design as <safe name>.json and says so', async () => {
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<TopBar />);
    act(() => {
      useEditor.getState().setName('My  cute/cat!');
      useEditor.getState().addObject(shape);
    });
    fireEvent.click(screen.getByRole('button', { name: strings.top.save }));
    const blob = (create.mock.calls[0] as unknown as [Blob])[0];
    expect(blob.type).toBe('application/json');
    expect(parseDesign(await blob.text()).doc).toEqual(useEditor.getState().doc);
    expect(click).toHaveBeenCalledTimes(1);
    expect(useEditor.getState().toast?.text).toBe(strings.top.saved);
  });

  it('Save names an empty name "design"', () => {
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: vi.fn() });
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    render(<TopBar />);
    act(() => useEditor.getState().setName('???'));
    fireEvent.click(screen.getByRole('button', { name: strings.top.save }));
    expect(names).toEqual(['design.json']);
  });

  it('Open of a bad file shows the error and keeps the design', async () => {
    const { container } = render(<TopBar />);
    act(() => void useEditor.getState().addObject(shape));
    const before = useEditor.getState().doc;
    upload(container, 'not json');
    await waitFor(() => expect(useEditor.getState().toast?.text).toBe(strings.file.openError));
    expect(useEditor.getState().doc).toBe(before);
  });

  it('Open of a design from a newer version says so', async () => {
    const { container } = render(<TopBar />);
    const d = JSON.parse(serializeDesign(emptyDoc())) as { v: number };
    d.v = 999;
    upload(container, JSON.stringify(d));
    await waitFor(() => expect(useEditor.getState().toast?.text).toBe(strings.file.newer));
  });

  it("Open of another app's JSON says it can't be opened and keeps the design (#28)", async () => {
    const { container } = render(<TopBar />);
    act(() => void useEditor.getState().addObject(shape));
    const before = useEditor.getState().doc;
    const d = JSON.parse(serializeDesign(emptyDoc())) as { app: string };
    d.app = 'some-other-app';
    upload(container, JSON.stringify(d));
    await waitFor(() => expect(useEditor.getState().toast?.text).toBe(strings.file.openError));
    expect(useEditor.getState().doc).toBe(before);
  });

  it('Open of a file of another kind says which files open, and keeps the design', async () => {
    const { container } = render(<TopBar />);
    act(() => void useEditor.getState().addObject(shape));
    const before = useEditor.getState().doc;
    const f = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(fileInput(container), { target: { files: [f] } });
    await waitFor(() => expect(useEditor.getState().toast?.text).toBe(strings.file.unsupported));
    expect(useEditor.getState().doc).toBe(before);
    for (const e of ['.json', '.exp', '.dst', '.pes', '.jef', '.vp3', '.xxx']) {
      expect(strings.file.unsupported).toContain(e);
    }
  });

  it('Open tries a small text file of no known kind as a design (a lost .json)', async () => {
    const { container } = render(<TopBar />);
    const f = new File([serializeDesign({ ...emptyDoc(), name: 'Kept' })], 'rose.json.txt', {
      type: 'text/plain',
    });
    fireEvent.change(fileInput(container), { target: { files: [f] } });
    await waitFor(() => expect(useEditor.getState().doc.name).toBe('Kept'));
  });

  it('Open of a picture hands it to the picture wizard', () => {
    const { container } = render(<TopBar />);
    const f = new File([new Uint8Array([0x89, 0x50])], 'cat.png', { type: 'image/png' });
    fireEvent.change(fileInput(container), { target: { files: [f] } });
    expect(useEditor.getState().modal).toBe('picture');
    expect(useWizard.getState().pending).toBe(f);
  });

  it('Open of a good file replaces the design and Undo brings the old one back', async () => {
    const { container } = render(<TopBar />);
    act(() => void useEditor.getState().addObject(shape));
    const old = useEditor.getState().doc;
    const next = { ...emptyDoc(), name: 'Opened' };
    upload(container, serializeDesign(next));
    await waitFor(() => expect(useEditor.getState().toast?.text).toBe(strings.top.opened));
    expect(useEditor.getState().doc).toEqual(next);
    act(() => useEditor.getState().undo());
    expect(useEditor.getState().doc.objects).toEqual(old.objects);
  });

  it('Open of a file with an unknown font says opened, then that letters were replaced', async () => {
    const { container } = render(<TopBar />);
    const d = JSON.parse(
      readFileSync(join(process.cwd(), 'test/fixtures/legacy-design.json'), 'utf8'),
    ) as { objects: Record<string, unknown>[] };
    d.objects = [{ ...(d.objects.find((o) => o.type === 'text') as object), font: 'comic-zz' }];
    upload(container, JSON.stringify(d));
    await waitFor(() => expect(useEditor.getState().toast?.text).toBe(strings.top.opened));
    expect(useEditor.getState().doc.objects[0]).toMatchObject({ font: 'fredoka' });
    await waitFor(
      () => expect(useEditor.getState().toast?.text).toBe(strings.file.lettersReplaced(1)),
      { timeout: 3000 },
    );
  });

  it('two Opens 1 s apart show only the second file notes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { container } = render(<TopBar />);
      const d = JSON.parse(
        readFileSync(join(process.cwd(), 'test/fixtures/legacy-design.json'), 'utf8'),
      ) as { objects: Record<string, unknown>[] };
      d.objects = [{ ...(d.objects.find((o) => o.type === 'text') as object), font: 'comic-zz' }];
      upload(container, JSON.stringify(d));
      await vi.waitFor(() => expect(useEditor.getState().toast?.text).toBe(strings.top.opened));
      await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
      upload(container, serializeDesign({ ...emptyDoc(), name: 'Second' }));
      await vi.waitFor(() => expect(useEditor.getState().doc.name).toBe('Second'));
      await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
      // The first file's pending note (due at 1.6 s) must have been cleared.
      expect(useEditor.getState().toast?.text).toBe(strings.top.opened);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('opening embroidery files', () => {
    const square = () => {
      const records = [];
      for (let i = 0; i < 40; i++)
        records.push({ x: i * 10, y: (i % 2) * 50, cmd: 'stitch' as const });
      records.push({ x: 0, y: 0, cmd: 'end' as const });
      return writeEmbroidery('pes', { records, threads: [{ rgb: [200, 30, 40], name: 'Red' }] });
    };
    const uploadBytes = (c: HTMLElement, bytes: Uint8Array, name: string) => {
      const f = new File([bytes as BlobPart], name);
      fireEvent.change(fileInput(c), { target: { files: [f] } });
    };

    it('adds a stitch-file object, selects it and Undo removes it', async () => {
      const { container } = render(<TopBar />);
      uploadBytes(container, square(), 'rose.pes');
      await waitFor(() =>
        expect(useEditor.getState().toast?.text).toBe(strings.stitchFile.added('rose')),
      );
      const s = useEditor.getState();
      expect(s.doc.objects).toHaveLength(1);
      expect(s.doc.objects[0]).toMatchObject({ type: 'stitches', name: 'rose' });
      expect(s.selIds()).toEqual([s.doc.objects[0]!.id]);
      act(() => useEditor.getState().undo());
      expect(useEditor.getState().doc.objects).toHaveLength(0);
    });

    it('says when the file is bigger than the hoop, and still adds it', async () => {
      act(() => useEditor.getState().setHoop('small'));
      const records = [];
      for (let i = 0; i < 9; i++) records.push({ x: i * 100, y: 0, cmd: 'stitch' as const });
      records.push({ x: 0, y: 0, cmd: 'end' as const });
      const wide = writeEmbroidery('dst', { records, threads: [] });
      const { container } = render(<TopBar />);
      uploadBytes(container, wide, 'wide.dst');
      await waitFor(() =>
        expect(useEditor.getState().toast?.text).toBe(strings.stitchFile.tooBig('wide')),
      );
      expect(useEditor.getState().doc.objects).toHaveLength(1);
    });

    it('a bad embroidery file toasts and adds nothing', async () => {
      const { container } = render(<TopBar />);
      uploadBytes(container, new Uint8Array([1, 2, 3]), 'bad.pes');
      await waitFor(() =>
        expect(useEditor.getState().toast?.text).toBe(strings.stitchFile.openError('bad.pes')),
      );
      expect(useEditor.getState().doc.objects).toHaveLength(0);
    });

    it('a .json file still opens as a design', async () => {
      const { container } = render(<TopBar />);
      upload(container, serializeDesign({ ...emptyDoc(), name: 'Mine' }));
      await waitFor(() => expect(useEditor.getState().toast?.text).toBe(strings.top.opened));
      expect(useEditor.getState().doc.name).toBe('Mine');
    });
  });
});
