import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toast } from '../../src/components/Toast';
import { resetEditor, useEditor } from '../../src/state/store';

beforeEach(() => {
  vi.useFakeTimers();
  resetEditor();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Toast', () => {
  it('shows a message for 3200 ms', () => {
    const { container } = render(<Toast />);
    expect(container.querySelector('.toast')).toBeNull();
    act(() => useEditor.getState().showToast('Hi'));
    expect(container.querySelector('.toast')).toHaveTextContent('Hi');
    act(() => void vi.advanceTimersByTime(3199));
    expect(container.querySelector('.toast')).not.toBeNull();
    act(() => void vi.advanceTimersByTime(2));
    expect(container.querySelector('.toast')).toBeNull();
  });

  it('a new message restarts the timer', () => {
    const { container } = render(<Toast />);
    act(() => useEditor.getState().showToast('A'));
    act(() => void vi.advanceTimersByTime(3000));
    act(() => useEditor.getState().showToast('A'));
    act(() => void vi.advanceTimersByTime(3000));
    expect(container.querySelector('.toast')).toHaveTextContent('A');
  });
});
