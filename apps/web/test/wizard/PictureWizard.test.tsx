import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEditor, useEditor } from '../../src/state/store';
import { openWizard, useWizard } from '../../src/state/wizard';
import { strings } from '../../src/strings';

const loadMock = vi.hoisted(() => ({ loadPicture: vi.fn() }));
vi.mock('../../src/wizard/load', () => ({ WORK: 800, loadPicture: loadMock.loadPicture }));

import PictureWizard from '../../src/wizard/PictureWizard';

const q = (c: ParentNode, sel: string) => c.querySelector<HTMLElement>(sel)!;
const photo = () => {
  const rgb = new Uint8ClampedArray(3 * 40 * 40).fill(255);
  return { rgb, w: 40, h: 40 };
};

beforeEach(() => {
  resetEditor();
  useWizard.setState({ mode: 'add', editId: null, step: 1, src: null, pending: null });
  loadMock.loadPicture.mockReset();
  loadMock.loadPicture.mockResolvedValue(photo());
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const png = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' });

async function toStep2() {
  const r = render(<PictureWizard />);
  fireEvent.change(q(r.container, '#file'), { target: { files: [png] } });
  await waitFor(() => expect(q(r.container, '#w2')).toBeTruthy());
  return r;
}

/** A lasso of `n` points round a square on the 40 x 40 photo. */
function lasso(c: HTMLElement, n: number) {
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([20 + 15 * Math.cos(a), 20 + 15 * Math.sin(a)]);
  }
  fireEvent.pointerDown(c, { clientX: pts[0]![0], clientY: pts[0]![1], pointerId: 1 });
  for (const p of pts.slice(1))
    fireEvent.pointerMove(c, { clientX: p[0], clientY: p[1], pointerId: 1 });
  fireEvent.pointerUp(c, { pointerId: 1 });
}

describe('opening', () => {
  it('Add picture opens step 1 and the tool stays Select', () => {
    useEditor.getState().setTool('picture');
    expect(useEditor.getState().modal).toBe('picture');
    expect(useEditor.getState().tool).toBe('select');
    expect(useWizard.getState()).toMatchObject({ mode: 'add', step: 1 });
    const { container } = render(<PictureWizard />);
    expect(q(container, '#wiz')).toBeTruthy();
    expect(q(container, '#wTitle')).toHaveTextContent(strings.wizard.title);
    expect(q(container, '#w1')).toBeTruthy();
    expect(container.querySelector('#wProg4')).toBeNull();
  });

  it('Trace opens in trace mode with its own title and the fourth step', () => {
    useEditor.getState().setTool('trace');
    expect(useEditor.getState().tool).toBe('select');
    const { container } = render(<PictureWizard />);
    expect(q(container, '#wTitle')).toHaveTextContent(strings.wizard.traceTitle);
    expect(q(container, '#wProg4')).toHaveTextContent(strings.wizard.progress[3]!);
  });

  it('Escape and the close button close it', () => {
    openWizard('add');
    const { container, unmount } = render(<PictureWizard />);
    fireEvent.click(q(container, '.x'));
    expect(useEditor.getState().modal).toBeNull();
    unmount();
    openWizard('add');
    render(<PictureWizard />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useEditor.getState().modal).toBeNull();
  });
});

describe('step 1', () => {
  beforeEach(() => openWizard('add'));

  it('picking a photo goes to step 2', async () => {
    const { container } = await toStep2();
    expect(loadMock.loadPicture).toHaveBeenCalledWith(png);
    expect(useWizard.getState().step).toBe(2);
    expect(q(container, '#wProg li.on')).toHaveTextContent(strings.wizard.progress[1]!);
    expect(useWizard.getState().src).toMatchObject({
      w: 40,
      h: 40,
      tighten: true,
      nColors: 5,
      simp: 4,
    });
  });

  it("a file that isn't a picture shows legacy's message and stays on step 1", async () => {
    loadMock.loadPicture.mockRejectedValue('not-image');
    const { container } = render(<PictureWizard />);
    fireEvent.change(q(container, '#file'), { target: { files: [png] } });
    await waitFor(() => expect(q(container, '#msg')).toHaveTextContent(strings.wizard.notImage));
    expect(strings.wizard.notImage).toBe(
      'That doesn’t look like a picture. Please choose a JPG or PNG.',
    );
    expect(useWizard.getState().step).toBe(1);
  });

  it("a picture that can't be decoded says so", async () => {
    loadMock.loadPicture.mockRejectedValue('cant-open');
    const { container } = render(<PictureWizard />);
    fireEvent.change(q(container, '#file'), { target: { files: [png] } });
    await waitFor(() => expect(q(container, '#msg')).toHaveTextContent(strings.wizard.cantOpen));
  });

  it('takes a photo that was dropped or pasted while it was closed', async () => {
    act(() => useWizard.setState({ pending: png }));
    render(<PictureWizard />);
    await waitFor(() => expect(useWizard.getState().step).toBe(2));
    expect(loadMock.loadPicture).toHaveBeenCalledWith(png);
  });

  it('the stitch-file link closes the wizard and clicks the Open picker', () => {
    const open = document.createElement('input');
    open.type = 'file';
    open.id = 'openFile';
    const click = vi.spyOn(open, 'click').mockImplementation(() => {});
    document.body.append(open);
    const { container } = render(<PictureWizard />);
    fireEvent.click(q(container, '#wStitchFile'));
    expect(useEditor.getState().modal).toBeNull();
    expect(click).toHaveBeenCalled();
    open.remove();
  });
});

describe('step 2', () => {
  beforeEach(() => openWizard('add'));

  it('Next is off until a loop or the whole picture is chosen', async () => {
    const { container } = await toStep2();
    expect(q(container, '#toW3')).toBeDisabled();
    expect(q(container, '#tighten')).toBeChecked();
    fireEvent.click(q(container, '#whole'));
    expect(q(container, '#toW3')).toBeEnabled();
    expect(useWizard.getState().src?.whole).toBe(true);
    fireEvent.click(q(container, '#redraw'));
    expect(q(container, '#toW3')).toBeDisabled();
  });

  it("a 3-point lasso doesn't enable Next", async () => {
    const { container } = await toStep2();
    lasso(q(container, '#wCut'), 3);
    expect(q(container, '#toW3')).toBeDisabled();
    expect(useWizard.getState().src?.loop).toBeNull();
  });

  it('a real loop enables Next and keeps its mask; Next goes to step 3', async () => {
    const { container } = await toStep2();
    lasso(q(container, '#wCut'), 24);
    expect(q(container, '#toW3')).toBeEnabled();
    const src = useWizard.getState().src!;
    expect(src.loop).toHaveLength(24);
    expect(src.mask[20 * 40 + 20]).toBe(1);
    expect(src.mask[0]).toBe(0);
    fireEvent.click(q(container, '#toW3'));
    expect(useWizard.getState().step).toBe(3);
  });

  it('Back returns to step 1', async () => {
    const { container } = await toStep2();
    fireEvent.click(screen.getByRole('button', { name: strings.wizard.back }));
    expect(useWizard.getState().step).toBe(1);
    expect(q(container, '#w1')).toBeTruthy();
  });
});
