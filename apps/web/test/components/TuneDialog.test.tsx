import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toast } from '../../src/components/Toast';
import { TuneDialog } from '../../src/components/TuneDialog';
import { resetEditor, useEditor } from '../../src/state/store';
import {
  NOTE_SEEN_KEY,
  openTune,
  tuneSet,
  tuneUndo,
  useTuneUI,
  useTuning,
} from '../../src/state/tuning';
import { strings } from '../../src/strings';
import { webPath } from '../paths';

const modal = () => useEditor.getState().modal;
const q = <T extends Element = HTMLElement>(c: ParentNode, sel: string) => c.querySelector<T>(sel)!;
const click = (el: Element) => fireEvent.click(el);

beforeEach(() => {
  while (tuneUndo()) {
    /* drain the session undo stack */
  }
  useTuning.setState({ tuning: {}, log: {}, canUndo: false });
  useTuneUI.setState({ tab: 'fix', fabric: 'woven', back: null });
  localStorage.clear();
  resetEditor();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(tab: 'test' | 'fix' | 'hand', fab: 'woven' | 'knit' | 'fleece' | 'towel') {
  const r = render(
    <>
      <TuneDialog />
      <Toast />
    </>,
  );
  act(() => openTune(tab, fab));
  return r;
}

describe('TuneDialog', () => {
  it('opens on the chosen tab and fabric, with the old-settings note only the first time', () => {
    const { container } = open('fix', 'woven');
    expect(q(container, '#tune .mhead h2')).toHaveTextContent(strings.tune.title);
    expect(q(container, '#tuneOldNote')).toHaveTextContent(strings.tune.oldNote);
    expect(q<HTMLSelectElement>(container, '#tFabric').value).toBe('woven');
    expect(q(container, '[data-ttab="fix"]')).toHaveClass('on');
    expect(localStorage.getItem(NOTE_SEEN_KEY)).toBe('1');
    click(q(container, '[data-tclose]'));
    expect(modal()).toBeNull();
    act(() => openTune('fix', 'woven'));
    expect(container.querySelector('#tuneOldNote')).toBeNull();
  });

  it('Escape closes it', () => {
    open('fix', 'woven');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(modal()).toBeNull();
  });

  it('Escape in the paste box keeps the screen open', () => {
    const { container } = open('fix', 'woven');
    click(q(container, '[data-tact="paste"]'));
    fireEvent.change(q(container, '#tPaste'), { target: { value: 'EMT2:' } });
    fireEvent.keyDown(q(container, '#tPaste'), { key: 'Escape' });
    expect(modal()).toBe('tune');
    expect(q<HTMLTextAreaElement>(container, '#tPaste').value).toBe('EMT2:');
  });

  it('a slider let go where the setting does not change snaps back to the stored value', () => {
    const { container } = open('hand', 'woven');
    const dens = q<HTMLInputElement>(container, '[data-tsl="dens"]');
    const stored = dens.value;
    fireEvent.change(dens, { target: { value: String(+stored - 0.004) } });
    expect(useTuning.getState().tuning.woven).toBeUndefined();
    expect(dens.value).toBe(stored);
  });

  it('a problem tap changes one setting, marks the fabric tuned and can be undone', () => {
    const { container } = open('fix', 'woven');
    click(q(container, '[data-tprob="gap"]'));
    const lis = [...container.querySelectorAll('.tresult li')].map((l) => l.textContent);
    expect(lis).toEqual(['Edge overlap: 0.25 mm → 0.35 mm']);
    expect(q(container, '.tresult b')).toHaveTextContent(strings.tune.changedFor('woven'));
    expect(q(container, '#tFabric option[value="woven"]').textContent).toBe(
      strings.fabrics.woven + strings.tune.tunedMark,
    );
    click(q(container, '[data-tact="undo"]'));
    expect(q(container, '#tFabric option[value="woven"]').textContent).toBe(strings.fabrics.woven);
    expect(q(container, '.tresult li')).toHaveTextContent(strings.tune.result.undone);
    expect(container.querySelector('[data-tact="undo"]')).toBeNull();
  });

  it('tapping loopy until the limit says so, and a machine problem shows its tip', () => {
    const { container } = open('fix', 'woven');
    for (let i = 0; i < 6; i++) click(q(container, '[data-tprob="loopy"]'));
    expect(q(container, '.tresult li')).toHaveTextContent(strings.tune.result.atLimit);
    click(q(container, '[data-tprob="nest"]'));
    expect(q(container, '.tresult li')).toHaveTextContent(strings.tune.result.machine);
    expect(q(container, '.ttip')).toHaveTextContent(strings.tune.tips.nest);
  });

  it('test answers for knit update the settings, show the tip and clear the answers', () => {
    const { container } = open('test', 'knit');
    click(q(container, '[data-tq="bars"][data-tv="4"]'));
    expect(q(container, '[data-tq="bars"][data-tv="4"]')).toHaveClass('on');
    fireEvent.change(q(container, '[data-tnum="cw"]'), { target: { value: '24' } });
    fireEvent.change(q(container, '[data-tnum="ch"]'), { target: { value: '26' } });
    click(q(container, '[data-tact="apply"]'));
    const lis = [...container.querySelectorAll('.tresult li')].map((l) => l.textContent);
    expect(lis).toContain('Widest satin: 6.0 mm → 4.5 mm');
    expect(lis).toContain('Edge overlap: 0.40 mm → 0.50 mm');
    expect(q(container, '.ttip')).toHaveTextContent(strings.tune.tips.stretch);
    expect(container.querySelector('[data-tq].on')).toBeNull();
    expect(q<HTMLInputElement>(container, '[data-tnum="cw"]').value).toBe('');
  });

  it('an answer chip clears when tapped again, and no answers means no change', () => {
    const { container } = open('test', 'woven');
    const chip = q(container, '[data-tq="gap"][data-tv="gap"]');
    click(chip);
    expect(chip).toHaveClass('on');
    click(chip);
    expect(chip).not.toHaveClass('on');
    click(q(container, '[data-tact="apply"]'));
    expect(q(container, '.tresult li')).toHaveTextContent(strings.tune.result.noChange);
  });

  it('Fine-tune: the under-fill slider also sets the satin one; normal puts back only one', () => {
    const { container } = open('hand', 'woven');
    const ul = q<HTMLInputElement>(container, '[data-tsl="ul"]');
    fireEvent.change(ul, { target: { value: '-16' } });
    const t = useTuning.getState();
    expect(t.tuning.woven).toMatchObject({ ul: 16, satUl: 12 });
    expect(t.log.woven).toHaveLength(1);
    click(q(container, '[data-tdef="ul"]'));
    expect(useTuning.getState().tuning.woven).toEqual({ satUl: 12 });
    expect(container.querySelector('[data-tdef="satUl"]')).not.toBeNull();
    expect(container.querySelector('[data-tdef="ul"]')).toBeNull();
  });

  it('the holding line checkbox sets edgeRun', () => {
    const { container } = open('hand', 'woven');
    click(q(container, '[data-tedge]'));
    expect(useTuning.getState().tuning.woven).toEqual({ edgeRun: true });
  });

  it('reset puts the fabric back to normal', () => {
    const { container } = open('fix', 'woven');
    expect(container.querySelector('[data-tact="reset"]')).toBeNull();
    expect(q(container, '.tfoot')).toHaveTextContent(strings.tune.foot.normal);
    click(q(container, '[data-tprob="gap"]'));
    click(q(container, '[data-tact="reset"]'));
    expect(useTuning.getState().tuning.woven).toBeUndefined();
    expect(q(container, '.tresult li')).toHaveTextContent('Woven is back to the normal settings.');
  });

  it('share copies an EMT2 code and toasts; paste loads it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const { container } = open('fix', 'woven');
    click(q(container, '[data-tprob="gap"]'));
    await act(async () => {
      click(q(container, '[data-tact="share"]'));
    });
    const code = writeText.mock.calls[0]![0] as string;
    expect(code.startsWith('EMT2:')).toBe(true);
    expect(useEditor.getState().toast?.text).toBe(strings.tune.copied);
    click(q(container, '[data-tact="reset"]'));
    click(q(container, '[data-tact="paste"]'));
    fireEvent.change(q(container, '#tPaste'), { target: { value: code } });
    click(q(container, '[data-tact="pasteok"]'));
    expect(q(container, '.tresult li')).toHaveTextContent(strings.tune.result.loaded('Woven'));
    expect(useTuning.getState().tuning.woven).toEqual({ pull: 0.35 });
  });

  it('share without a clipboard shows the code', () => {
    vi.stubGlobal('navigator', {});
    const { container } = open('fix', 'woven');
    click(q(container, '[data-tact="share"]'));
    const lis = [...container.querySelectorAll('.tresult li')].map((l) => l.textContent);
    expect(lis[0]).toBe(strings.tune.copyThis);
    expect(lis[1]!.startsWith('EMT2:')).toBe(true);
  });

  it('lists what has changed, newest first', () => {
    tuneSet('woven', { pull: 0.35 }, 'first');
    tuneSet('woven', { dens: 0.9 }, 'second');
    const { container } = open('fix', 'woven');
    expect(q(container, 'details summary')).toHaveTextContent(strings.tune.foot.changes(2));
    const items = [...container.querySelectorAll('details li')].map((l) => l.textContent);
    expect(items[0]).toContain('second');
    expect(items[1]).toContain('first');
  });

  it('changing the fabric clears the result and the answers', () => {
    const { container } = open('fix', 'woven');
    click(q(container, '[data-tprob="gap"]'));
    fireEvent.change(q(container, '#tFabric'), { target: { value: 'knit' } });
    expect(container.querySelector('.tresult')).toBeNull();
    expect(useTuneUI.getState().fabric).toBe('knit');
    click(q(container, '[data-ttab="test"]'));
    click(q(container, '[data-tq="gap"][data-tv="gap"]'));
    fireEvent.change(q(container, '#tFabric'), { target: { value: 'woven' } });
    expect(container.querySelector('[data-tq].on')).toBeNull();
  });

  it('Done returns to the screen it was opened from', () => {
    const { container } = open('fix', 'woven');
    act(() => openTune('fix', 'woven', 'export'));
    click(q(container, '.nav [data-tclose]'));
    expect(modal()).toBe('export');
  });

  it('has nothing wider than its card in the new CSS', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(webPath('src/styles/app.css'), 'utf8');
    const tail = css.slice(css.indexOf('Dial in how it sews'));
    expect(tail).not.toMatch(/min-width:\s*(?:[4-9]\d\d|\d{4,})px/);
  });
});
