import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  abandonPrintWindow,
  esc,
  openPrintWindow,
  printWindow,
  richHtml,
} from '../../src/export/print';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';

afterEach(() => {
  vi.restoreAllMocks();
  resetEditor();
});

describe('esc and richHtml', () => {
  it('escapes & < > " and the apostrophe', () => {
    expect(esc('<a&"b">')).toBe('&lt;a&amp;&quot;b&quot;&gt;');
    expect(esc("it's")).toBe('it&#39;s');
  });
  it('escapes, then makes **x** bold', () => {
    expect(richHtml('Print at **100%** <now>')).toBe('Print at <b>100%</b> &lt;now&gt;');
  });
});

describe('printWindow', () => {
  const stub = () => {
    const write = vi.fn();
    const close = vi.fn();
    vi.spyOn(window, 'open').mockReturnValue({ document: { write, close } } as unknown as Window);
    return { write, close };
  };

  it('toasts and returns false when the pop-up is blocked', () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    expect(printWindow('T', '<p/>')).toBe(false);
    expect(useEditor.getState().toast?.text).toBe(strings.print.popupBlocked);
  });

  it('writes the escaped title, the body and the self-print', () => {
    const { write, close } = stub();
    expect(printWindow('A <b> title', '<p>hi</p>')).toBe(true);
    const html = write.mock.calls[0]![0] as string;
    expect(html).toContain('<title>A &lt;b&gt; title</title>');
    expect(html).toContain('<p>hi</p>');
    expect(html).toContain('onload=()=>{print()}');
    expect(close).toHaveBeenCalled();
  });

  it('leaves the self-print out in E2E builds', () => {
    vi.stubGlobal('__E2E__', true);
    try {
      const { write } = stub();
      printWindow('T', '<p/>');
      expect(write.mock.calls[0]![0]).not.toContain('print()');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('openPrintWindow and abandonPrintWindow', () => {
  it('toasts and returns null when the pop-up is blocked', () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    expect(openPrintWindow()).toBeNull();
    expect(useEditor.getState().toast?.text).toBe(strings.print.popupBlocked);
  });

  it('opens a blank window with a word while the page is made, writing nothing yet', () => {
    const body = document.createElement('body');
    const write = vi.fn();
    const w = { document: { body, write, close: vi.fn() } } as unknown as Window;
    const open = vi.spyOn(window, 'open').mockReturnValue(w);
    expect(openPrintWindow()).toBe(w);
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(body.textContent).toBe(strings.print.preparing);
    expect(write).not.toHaveBeenCalled();
  });

  it('closes the window and says the page failed', () => {
    const close = vi.fn();
    abandonPrintWindow({ close } as unknown as Window);
    expect(close).toHaveBeenCalled();
    expect(useEditor.getState().toast?.text).toBe(strings.print.failed);
  });
});
