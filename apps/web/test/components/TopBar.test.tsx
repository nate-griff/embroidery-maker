import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDesign, serializeDesign } from '../../src/doc/file';
import { emptyDoc } from '../../src/doc/model';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';
import { TopBar } from '../../src/components/TopBar';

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
    expect(fileInput(container)).toHaveAttribute('accept', '.json,application/json');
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
});
