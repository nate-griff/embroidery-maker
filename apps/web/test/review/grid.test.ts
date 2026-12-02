// The review page's batch grid (src/review/grid.ts): the hairline flag, the review snippet and the
// good / ok / hide buttons.
import { LEGACY_FONTS } from '@em/engine';
import { describe, expect, it, vi } from 'vitest';
import { HAIRLINE_FLAG, HAIRLINE_FONTS, mountGrid, reviewSnippet } from '../../src/review/grid';

describe('review grid', () => {
  it('lists pirata-one and new-rocker as hairline fonts, and both are real legacy fonts', () => {
    expect([...HAIRLINE_FONTS].sort()).toEqual(['new-rocker', 'pirata-one']);
    for (const id of HAIRLINE_FONTS) expect(LEGACY_FONTS.some((f) => f.id === id)).toBe(true);
  });

  it('writes the marks as {id: review} JSON', () => {
    expect(
      JSON.parse(
        reviewSnippet(
          new Map([
            ['fredoka', 'good'],
            ['anton', 'hidden'],
          ]),
        ),
      ),
    ).toEqual({
      fredoka: 'good',
      anton: 'hidden',
    });
  });

  it('flags the hairline fonts and copies the marks on a click', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn((t: string) => (written.push(t), Promise.resolve())) },
      configurable: true,
    });
    const root = document.createElement('div');
    document.body.append(root);
    mountGrid(root, { fonts: LEGACY_FONTS, renderSvg: () => Promise.resolve('<svg></svg>') });
    expect(root.querySelectorAll('.row')).toHaveLength(76);
    const flags = [...root.querySelectorAll('[data-hairline]')];
    expect(flags.map((f) => (f as HTMLElement).dataset.hairline).sort()).toEqual([
      'new-rocker',
      'pirata-one',
    ]);
    expect(flags[0]!.textContent).toBe(HAIRLINE_FLAG);
    (
      root.querySelector('.row[data-font="fredoka"] button[data-review="good"]') as HTMLElement
    ).click();
    (
      root.querySelector('.row[data-font="anton"] button[data-review="hidden"]') as HTMLElement
    ).click();
    expect(JSON.parse(written.at(-1)!)).toEqual({ fredoka: 'good', anton: 'hidden' });
  });
});
