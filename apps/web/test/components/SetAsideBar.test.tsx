import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SetAsideBar } from '../../src/components/SetAsideBar';
import { serializeDesign } from '../../src/doc/file';
import { dismissSetAside, noteSetAside } from '../../src/persist/setAside';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

beforeEach(() => {
  resetEditor();
  dismissSetAside();
});
afterEach(cleanup);

const twoShapes = () => {
  for (let i = 0; i < 2; i++)
    useEditor.getState().addObject({
      type: 'shape',
      kind: 'heart',
      x: i,
      y: 2,
      w: 20,
      h: 20,
      rot: 0,
      flip: false,
      color: [1, 2, 3],
      outlineColor: [20, 20, 20],
      outlineW: 2,
      outline: false,
      filled: true,
    } as never);
  const text = serializeDesign(useEditor.getState().doc);
  resetEditor();
  return text;
};

describe('SetAsideBar (#126)', () => {
  it('shows nothing until a design is kept aside, then restores it', async () => {
    const { container, getByText } = render(<SetAsideBar />);
    expect(container.querySelector('.warnbar')).toBeNull();
    const text = twoShapes();
    act(() => noteSetAside({ text, readable: true, kv: null }));
    expect(container.querySelector('.warnbar')).toHaveTextContent(strings.setAside.kept);
    fireEvent.click(getByText(strings.setAside.restore));
    await waitFor(() => expect(container.querySelector('.warnbar')).toBeNull());
    expect(serializeDesign(useEditor.getState().doc)).toBe(text);
  });

  it('an unreadable copy offers Save a copy, and Dismiss hides the bar', () => {
    const { container, getByText, queryByText } = render(<SetAsideBar />);
    act(() => noteSetAside({ text: '{corrupt', readable: false, kv: null }));
    expect(container.querySelector('.warnbar')).toHaveTextContent(strings.setAside.unreadable);
    expect(queryByText(strings.setAside.restore)).toBeNull();
    expect(getByText(strings.setAside.saveCopy)).toBeTruthy();
    fireEvent.click(getByText(strings.setAside.dismiss));
    expect(container.querySelector('.warnbar')).toBeNull();
  });

  it('a copy no store could keep says it will be lost, and offers Restore and Save a copy (#98)', () => {
    const { container, getByText, queryByText, rerender } = render(<SetAsideBar />);
    act(() => noteSetAside({ text: twoShapes(), readable: true, kv: null, kept: false }));
    expect(container.querySelector('.warnbar')).toHaveTextContent(strings.setAside.notKept);
    expect(getByText(strings.setAside.restore)).toBeTruthy();
    expect(getByText(strings.setAside.saveCopy)).toBeTruthy();
    act(() => noteSetAside({ text: '{corrupt', readable: false, kv: null, kept: false }));
    rerender(<SetAsideBar />);
    expect(container.querySelector('.warnbar')).toHaveTextContent(
      strings.setAside.unreadableNotKept,
    );
    expect(queryByText(strings.setAside.restore)).toBeNull();
    expect(getByText(strings.setAside.saveCopy)).toBeTruthy();
  });
});
