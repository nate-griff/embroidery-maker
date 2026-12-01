import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SaveWarning } from '../../src/components/SaveWarning';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

beforeEach(resetEditor);
afterEach(cleanup);

describe('SaveWarning', () => {
  it('renders only when saving has failed', () => {
    const { container } = render(<SaveWarning />);
    expect(container.querySelector('.warnbar')).toBeNull();
    act(() => useEditor.getState().setSaveFailed(true));
    expect(container.querySelector('.warnbar')).toHaveTextContent(strings.saveWarning);
    act(() => useEditor.getState().setSaveFailed(false));
    expect(container.querySelector('.warnbar')).toBeNull();
  });
});
