import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

vi.mock('../../src/canvas/textLayout', async (orig) => ({
  ...(await orig<typeof import('../../src/canvas/textLayout')>()),
  canvasMeasurer: () => ({ width: (t: string) => t.length * 50 }),
}));

import { Toolbar } from '../../src/components/Toolbar';

afterEach(cleanup);
beforeEach(() => resetEditor());

const ORDER = [
  'select',
  'picture',
  'trace',
  'text',
  'shape',
  'brush',
  'eraser',
  'templates',
  'layers',
  'bucket',
] as const;

describe('Toolbar', () => {
  it('renders the tool buttons in legacy order with their labels', () => {
    const { container } = render(<Toolbar />);
    const btns = [...container.querySelectorAll('button.tool')];
    expect(btns.map((b) => b.getAttribute('data-tool'))).toEqual([...ORDER]);
    expect(btns.map((b) => b.textContent)).toEqual(ORDER.map((t) => strings.tools[t]));
    expect(container.querySelectorAll('hr')).toHaveLength(3);
    for (const t of ['picture', 'trace', 'text', 'shape', 'templates']) {
      expect(container.querySelector(`[data-tool="${t}"]`)).toHaveClass('add');
    }
    expect(container.querySelector('[data-tool="select"]')).not.toHaveClass('add');
    expect(container.querySelectorAll('button.tool svg')).toHaveLength(ORDER.length);
  });

  it('marks the current tool', () => {
    const { container } = render(<Toolbar />);
    expect(container.querySelector('.tool.on')).toHaveAttribute('data-tool', 'select');
    fireEvent.click(screen.getByRole('button', { name: strings.tools.brush }));
    expect(useEditor.getState().tool).toBe('brush');
    expect(container.querySelectorAll('.tool.on')).toHaveLength(1);
    expect(container.querySelector('.tool.on')).toHaveAttribute('data-tool', 'brush');
  });

  it('Add words adds a text object (once the font is ready) and selects it', async () => {
    render(<Toolbar />);
    fireEvent.click(screen.getByRole('button', { name: strings.tools.text }));
    await waitFor(() => expect(useEditor.getState().doc.objects).toHaveLength(1));
    const s = useEditor.getState();
    expect(s.doc.objects).toHaveLength(1);
    expect(s.doc.objects[0]).toMatchObject({ type: 'text', text: 'Your words' });
    expect(s.sel).toBe(s.doc.objects[0]?.id);
    expect(s.tool).toBe('select');
  });
});
