import { afterEach, describe, expect, it, vi } from 'vitest';
import { hoopById } from '../../src/doc/model';
import type { ThreadRow } from '../../src/export/model';
import { planPicture, testSheetHtml, threadListHtml } from '../../src/export/sheets';
import { strings } from '../../src/strings';
import { TESTERS } from '../../src/templates/testers';
import { recordingContext } from '../canvas/recordingContext';

const spec = (id: string) => TESTERS.find((t) => t.id === id)!;
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ');

const rows: ThreadRow[] = [
  {
    n: 1,
    rgb: [200, 30, 40],
    name: 'red <b>',
    yards: 1,
    stitches: 1234,
    steps: ['Stop and place fabric', 'Trim it'],
  },
  { n: 2, rgb: [50, 100, 200], name: 'blue', yards: 1, stitches: 7, steps: [] },
];

describe('threadListHtml', () => {
  const html = threadListHtml('Emma <3', rows, 'data:x');
  it('titles the page and escapes every text', () => {
    expect(html).toContain('Emma &lt;3: thread colors in order');
    expect(html).toContain('red &lt;b&gt;');
    expect(html).not.toContain('Emma <3');
  });
  it('has one row per colour plus one per step', () => {
    expect(html.match(/<tr>/g)).toHaveLength(4);
    expect(html).toContain('Trim it');
    expect(html).toContain('width:26px;height:26px');
  });
  it('shows the stitches with a thousands comma and the picture 340 px wide', () => {
    expect(html).toContain('1,234 stitches');
    expect(html).toContain('width:340px');
    expect(html).toContain('src="data:x"');
  });
});

describe('testSheetHtml', () => {
  it('the sampler has its bars, the outline circle and the woven setup', () => {
    const h = testSheetHtml(spec('sampler'), 'Sampler');
    expect(h).toContain('1.5, 2.5, 4, 6, 8 mm');
    expect(h).not.toContain('Black line circle and purple');
    expect(h).toContain('<b>Black circle outline.</b>');
    expect(h).toContain(strings.sheet.setup.woven.needle);
    expect(h).toContain(strings.stabilizer.woven);
    expect(h).toContain('Gold squares');
    // legacy L3877: commas for the left-to-right list, slashes only for the list you circle
    expect(h).toContain('density left to right: light, normal, dense.');
    expect(h).toContain('light &nbsp;/&nbsp; normal &nbsp;/&nbsp; dense');
  });
  it('the knit has the gold circle at 26 mm and purple squares', () => {
    const h = testSheetHtml(spec('test-knit'), 'Knit');
    expect(h).toContain('<b>Gold circle.</b>');
    expect(h).toContain('26 mm');
    expect(h).toContain('Purple squares');
    expect(h).not.toContain('Black circle outline');
  });
  it('fleece and towel have the rings item', () => {
    expect(testSheetHtml(spec('test-fleece'), 'F')).toContain('Black line circle and purple');
    expect(testSheetHtml(spec('test-towel'), 'T')).toContain(
      strings.stabilizer.towel.replace("'", '&#39;'),
    );
  });
  it('escapes the name and speaks to the reader', () => {
    const h = testSheetHtml(spec('test-towel'), 'A <b> & B');
    expect(h).toContain('A &lt;b&gt; &amp; B: setup sheet &amp; checklist');
    for (const t of TESTERS) {
      const words = text(testSheetHtml(t, 'x'));
      expect(words).not.toMatch(/\b(her|she|hers)\b/i);
    }
    expect(text(h)).toContain('your bobbin case');
    expect(text(h)).toContain('What you actually used');
  });
});

describe('planPicture', () => {
  afterEach(() => vi.restoreAllMocks());
  it('draws the whole plan with the sew player and returns the data URL', () => {
    const rec = recordingContext({ width: () => 0 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      rec.ctx as unknown as RenderingContext,
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAA');
    const plan = {
      records: [
        { cmd: 'stitch' as const, x: 0, y: 0 },
        { cmd: 'stitch' as const, x: 50, y: 0 },
      ],
      threads: [{ rgb: [1, 2, 3] as [number, number, number], name: 'x' }],
    };
    expect(planPicture(plan, hoopById('medium'), '#fff')).toBe('data:image/png;base64,AAA');
    expect(rec.of('fillRect')[0]!.args).toEqual([0, 0, 760, 760]);
    expect(rec.of('stroke').length).toBeGreaterThan(1);
  });
  it('returns an empty string with no canvas', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(planPicture({ records: [], threads: [] }, hoopById('medium'), '#fff')).toBe('');
  });
});
