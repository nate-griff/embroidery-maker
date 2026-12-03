// Its own file: loaded fonts are cached per module, so a font that fails must not have loaded before.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { st } from './helpers';
import { RightPanel } from '../../src/panels/RightPanel';
import { resetEditor } from '../../src/state/store';
import { strings } from '../../src/strings';
import { MONOGRAMS } from '../../src/templates/monograms';

vi.mock('../../src/fonts/load', async (orig) => {
  const { diskFonts } = await import('../templates/fontsFromDisk');
  return diskFonts(await orig(), new Set(['violin_serif']));
});

afterEach(cleanup);
beforeEach(() => {
  resetEditor();
  st().setTool('templates');
});

describe('TemplatesPanel when a font will not load', () => {
  it('toasts that the letters did not load and adds nothing', async () => {
    render(<RightPanel />);
    fireEvent.click(screen.getByText(MONOGRAMS.find((t) => t.id === 'mono-scallop')!.name));
    fireEvent.click(screen.getByText(strings.tpl.add));
    await waitFor(() => expect(st().toast?.text).toBe(strings.tpl.fontsFailed));
    expect(st().doc.objects).toHaveLength(0);
    expect(st().canUndo).toBe(false);
    expect(st().tool).toBe('templates');
  });
});
