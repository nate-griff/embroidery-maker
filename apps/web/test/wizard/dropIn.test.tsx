import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as stitch from '../../src/doc/stitchFile';
import { resetEditor, useEditor } from '../../src/state/store';
import { openWizard, useWizard } from '../../src/state/wizard';
import { usePictureDrop } from '../../src/wizard/dropIn';

function Harness() {
  usePictureDrop();
  return null;
}
const drop = (f: File) => {
  const e = new Event('drop', { cancelable: true }) as Event & { dataTransfer?: unknown };
  e.dataTransfer = { files: [f] };
  act(() => void window.dispatchEvent(e));
};
const png = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' });

beforeEach(() => {
  resetEditor();
  useWizard.setState({ mode: 'add', editId: null, step: 1, src: null, pending: null });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('usePictureDrop', () => {
  it('opens the wizard with a dropped picture', () => {
    render(<Harness />);
    drop(png);
    expect(useEditor.getState().modal).toBe('picture');
    expect(useWizard.getState().pending).toBe(png);
  });

  it('ignores a picture unless the wizard is closed or on step 1', () => {
    render(<Harness />);
    openWizard('add');
    useWizard.setState({ step: 2 });
    drop(png);
    expect(useWizard.getState().pending).toBeNull();
  });

  it('adds a dropped stitch file, closing the wizard first', async () => {
    const add = vi.spyOn(stitch, 'addStitchFile').mockResolvedValue();
    render(<Harness />);
    openWizard('add');
    const f = new File([new Uint8Array([1])], 'x.DST');
    drop(f);
    expect(useEditor.getState().modal).toBeNull();
    expect(add).toHaveBeenCalledWith(f);
  });
});
