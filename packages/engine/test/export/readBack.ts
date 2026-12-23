import { parseFixture, type FixtureElement } from '../corpus/loadFixture';

/**
 * Read an Ink/Stitch SVG export (6a's or the whole-design one) back with the corpus loader, which
 * takes only 100 mm fixtures centred on (50, 50): the hoop-sized header becomes 100 mm and the
 * design layer moves by (50 - w/2, 50 - h/2), so the loader's hoop-centred coordinates are the
 * design's own mm.
 */
export function readBack(svg: string): FixtureElement[] {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!;
  const [w, h] = [Number(m[1]), Number(m[2])];
  const fixed = svg
    .replace(/width="[\d.]+mm"/, 'width="100mm"')
    .replace(/height="[\d.]+mm"/, 'height="100mm"')
    .replace(/viewBox="[^"]*"/, 'viewBox="0 0 100 100"')
    .replace(
      '<g id="design"',
      `<g transform="translate(${50 - w / 2} ${50 - h / 2})"><g id="design"`,
    )
    .replace('</svg>', '</g></svg>');
  return parseFixture(fixed, 'export').elements;
}
