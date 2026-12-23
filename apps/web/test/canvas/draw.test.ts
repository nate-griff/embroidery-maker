import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureFont, inkFont } from '../../src/canvas/fonts';
import { inkTextShape } from '../../src/canvas/inkText';
import { diskFetch } from '../plan/diskFetch';
import { inkObj } from './inkObj';
import {
  deviceRect,
  drawKnockedShape,
  drawScene,
  handlePoints,
  tracedGone,
  type DrawDeps,
  type Scene,
} from '../../src/canvas/draw';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { toScreen, layoutView, type View } from '../../src/canvas/view';
import {
  emptyDoc,
  hoopById,
  type DesignObject,
  type ShapeObject,
  type TextObject,
} from '../../src/doc/model';
import { strings } from '../../src/strings';
import { bitmapObj } from './bitmapObj';
import { stitchesObj } from './stitchesObj';
import { recordingContext } from './recordingContext';
import { drawKnocker } from '../../src/canvas/textDraw';

vi.mock('../../src/fonts/load', async (orig) => {
  const m = await orig<typeof import('../../src/fonts/load')>();
  return { ...m, loadInkstitchFont: (id: string) => m.loadInkstitchFont(id, diskFetch) };
});

// a mock left by a failing test must not leak into the next one (#89)
afterEach(() => {
  vi.restoreAllMocks();
});

const measure: TextMeasurer = { width: (t) => t.length * 50 };
const paths: string[] = [];
const deps: DrawDeps = {
  measure,
  path: (d) => {
    paths.push(d);
    return {} as Path2D;
  },
};

const view = (coarse = false): View =>
  layoutView(
    { w: 800, h: 600, s: 1, ox: 0, oy: 0, zoom: 1, panX: 0, panY: 0, coarse },
    hoopById('medium'),
  );

const shape = (over: Partial<ShapeObject> = {}): ShapeObject => ({
  id: 1,
  type: 'shape',
  x: 0,
  y: 0,
  rot: 0,
  kind: 'heart',
  w: 40,
  h: 40,
  color: [200, 30, 40],
  filled: true,
  outline: false,
  outlineColor: [0, 0, 0],
  outlineW: 2,
  ...over,
});

const scene = (objects: DesignObject[], over: Partial<Scene> = {}): Scene => ({
  doc: { ...emptyDoc(), objects },
  sel: null,
  multi: [],
  grid: false,
  pen: [],
  guides: [],
  ...over,
});

function render(s: Scene, v = view()) {
  const r = recordingContext(measure);
  drawScene(r.ctx, v, s, deps);
  return r;
}

const texts = (r: ReturnType<typeof render>) => r.of('fillText').map((c) => c.args[0]);
const label = strings.canvas.hoopLabel(strings.hoops.medium, '3.9', '5.1');

describe('drawScene', () => {
  it('an empty doc shows both empty-state lines and the hoop label', () => {
    const t = texts(render(scene([])));
    expect(t).toContain(strings.canvas.empty1);
    expect(t).toContain(strings.canvas.empty2);
    expect(t).toContain(label);
  });

  it('a custom hoop is labelled "Your hoop"', () => {
    const doc = { ...emptyDoc(), hoop: '140x203' as const };
    const t = texts(render(scene([], { doc })));
    expect(t).toContain(strings.canvas.hoopLabel(strings.hoopCustom.name, '5.5', '8.0'));
  });

  it('a doc with a shape has no empty-state lines', () => {
    const t = texts(render(scene([shape()])));
    expect(t).not.toContain(strings.canvas.empty1);
    expect(t).not.toContain(strings.canvas.empty2);
    expect(t).toContain(label);
  });

  it('fills a code-drawn shape in its colour', () => {
    const r = render(scene([shape()]));
    const fill = r.of('fill').find((c) => c.state.fillStyle === 'rgb(200,30,40)');
    expect(fill).toBeDefined();
    expect(r.of('bezierCurveTo')).toHaveLength(4); // the heart
  });

  it('draws a library shape through the injected path factory', () => {
    paths.length = 0;
    const r = render(scene([shape({ kind: 'tree' })]));
    expect(paths.length).toBeGreaterThan(0);
    expect(r.of('fill').length).toBeGreaterThan(0);
  });

  it('draws words with the object colour', () => {
    const r = render(
      scene([
        {
          id: 2,
          type: 'text',
          x: 0,
          y: 0,
          rot: 0,
          text: 'Hi',
          font: 'fredoka',
          size: 20,
          color: [10, 20, 30],
          arch: 0,
          filled: true,
          outline: false,
          outlineColor: [0, 0, 0],
          outlineW: 1.5,
          shadow: false,
          shadowColor: [0, 0, 0],
        },
      ]),
    );
    const hi = r.of('fillText').find((c) => c.args[0] === 'Hi');
    expect(hi?.state.fillStyle).toBe('rgb(10,20,30)');
    expect(hi?.state.font).toContain('EM fredoka');
  });

  it('Stitches: Outline draws legacy-font words as a thin line in the text colour, not filled (#125)', () => {
    const word: TextObject = {
      id: 2,
      type: 'text',
      x: 0,
      y: 0,
      rot: 0,
      text: 'Hi',
      font: 'fredoka',
      size: 20,
      color: [10, 20, 30],
      arch: 0,
      filled: true,
      outline: true,
      outlineColor: [1, 2, 3],
      outlineW: 1.5,
      shadow: false,
      shadowColor: [0, 0, 0],
      stitch: 'outline',
    };
    const r = render(scene([word]));
    expect(r.of('fillText').some((c) => c.args[0] === 'Hi')).toBe(false);
    const strokes = r.of('strokeText').filter((c) => c.args[0] === 'Hi');
    const line = strokes.find((c) => c.state.strokeStyle === 'rgb(10,20,30)');
    // 0.4 mm at size / 100 per font unit
    expect(line?.state.lineWidth).toBeCloseTo(0.4 / 0.2);
    // the border band is centred on the letter edge, as the planner sews it: outlineW wide
    const band = strokes.find((c) => c.state.strokeStyle === 'rgb(1,2,3)');
    expect(band?.state.lineWidth).toBeCloseTo(1.5 / 0.2);
    // other choices still fill the letters
    const auto = render(scene([{ ...word, stitch: 'satin' }]));
    expect(auto.of('fillText').some((c) => c.args[0] === 'Hi')).toBe(true);
  });

  it('Stitches: Outline draws a shape as a thin line in its colour, with no fill or border (#125)', () => {
    for (const kind of ['heart', 'tree']) {
      const r = render(scene([shape({ kind, stitch: 'outline', outline: true })]));
      expect(r.of('fill').some((c) => c.state.fillStyle === 'rgb(200,30,40)')).toBe(false);
      const strokes = r.of('stroke');
      expect(strokes.some((c) => c.state.strokeStyle === 'rgb(0,0,0)')).toBe(false);
      const line = strokes.find((c) => c.state.strokeStyle === 'rgb(200,30,40)');
      expect(line?.state.lineWidth).toBe(0.4);
    }
  });

  it('draws the dashed selection box and two handles of radius 14 (19 on touch)', () => {
    for (const [coarse, hr] of [
      [false, 14],
      [true, 19],
    ] as const) {
      const r = render(scene([shape()], { sel: 1 }), view(coarse));
      const box = r
        .of('stroke')
        .find((c) => c.state.strokeStyle === '#b5476b' && c.state.dash.join() === '7,5');
      expect(box).toBeDefined();
      expect(r.of('arc').filter((c) => c.args[2] === hr)).toHaveLength(2);
    }
  });

  it('handlePoints puts the scale handle on the box corner and rotate above the top', () => {
    const v = view();
    const o = shape();
    const h = handlePoints(v, o, measure);
    const [cx, cy] = toScreen(v, 20, 20);
    expect(h.scale[0]).toBeCloseTo(cx + 5, 9);
    expect(h.scale[1]).toBeCloseTo(cy + 5, 9);
    const [tx, ty] = toScreen(v, 0, -20);
    expect(h.rotate[0]).toBeCloseTo(tx, 9);
    expect(h.rotate[1]).toBeCloseTo(ty - 5 - 14 * 2.4, 9);
  });

  it('draws a multi-selection box with one scale handle', () => {
    const r = render(scene([shape(), shape({ id: 3, x: 30 })], { multi: [1, 3] }));
    expect(r.of('arc').filter((c) => c.args[2] === 14)).toHaveLength(1);
  });

  it('grid adds the inch rulers', () => {
    expect(texts(render(scene([])))).not.toContain(`1${strings.canvas.inchMark}`);
    expect(texts(render(scene([], { grid: true })))).toContain(`1${strings.canvas.inchMark}`);
  });

  it('does not draw a hidden object', () => {
    const r = render(scene([shape({ hidden: true })]));
    expect(r.of('bezierCurveTo')).toHaveLength(0);
    expect(r.of('fill').some((c) => c.state.fillStyle === 'rgb(200,30,40)')).toBe(false);
  });

  it('draws a stitch file object through drawObject, placed and turned', () => {
    const r = render(scene([stitchesObj({ x: 12, y: 7, rot: 30 })]));
    expect(r.of('translate').some((c) => c.args[0] === 12 && c.args[1] === 7)).toBe(true);
    expect(r.of('stroke').filter((c) => c.state.strokeStyle === 'rgb(200,30,40)')).toHaveLength(1);
  });

  it('draws a picture through drawObject, placed and turned, as an image', () => {
    vi.spyOn(document, 'createElement').mockImplementation((() => ({
      width: 0,
      height: 0,
      getContext: () => ({
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: () => undefined,
      }),
    })) as unknown as typeof document.createElement);
    const r = render(
      scene([bitmapObj(10, 10, new Array(100).fill(0), { x: 12, y: 7, rot: 30, mmW: 30 })]),
    );
    expect(r.of('translate').some((c) => c.args[0] === 12 && c.args[1] === 7)).toBe(true);
    const d = r.of('drawImage');
    expect(d).toHaveLength(1);
    expect(d[0]!.args.slice(1)).toEqual([-15, -15, 30, 30]);
    expect(texts(r)).not.toContain(strings.canvas.empty1);
  });

  it('draws guides and the pen preview', () => {
    const r = render(
      scene([], {
        guides: [{ x: 5, y: null }],
        pen: [
          [0, 0],
          [10, 10],
        ],
        cursor: [300, 300],
      }),
    );
    expect(r.of('stroke').some((c) => c.state.strokeStyle === '#e0457b')).toBe(true);
    const radii = r.of('arc').map((c) => c.args[2]);
    expect(radii).toEqual([14 * 0.8, 6]);
  });

  it('draws three placed pen points as three arcs with a larger first and the path so far', () => {
    const r = render(
      scene([], {
        pen: [
          [0, 0],
          [10, 0],
          [10, 10],
        ],
      }),
    );
    const pen = r.of('arc').filter((c) => c.state.strokeStyle === '#b5476b');
    expect(r.of('arc').map((c) => c.args[2])).toEqual([14 * 0.8, 6, 6]);
    expect(pen).toHaveLength(3);
    const first = r.calls.findIndex((c) => c.op === 'stroke' && c.state.strokeStyle === '#b5476b');
    expect(first).toBeGreaterThan(-1);
    const upTo = r.calls.slice(0, first);
    expect(upTo.filter((c) => c.op === 'lineTo').slice(-2)).toHaveLength(2);
  });

  it('draws a smoothed custom shape with curves and a traced shape with holes evenodd', () => {
    const pts: [number, number][] = [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0, 0.5],
    ];
    const r = render(scene([shape({ kind: 'custom', pts, smooth: true })]));
    expect(r.of('bezierCurveTo')).toHaveLength(3);
    const ring = render(scene([shape({ kind: 'custom', rings: [pts, pts], smooth: false })]));
    expect(ring.of('fill').some((c) => c.args[0] === 'evenodd')).toBe(true);
    const band = render(scene([shape({ kind: 'band', inner: 0.5 })]));
    expect(band.of('ellipse')).toHaveLength(2);
    expect(band.of('fill').some((c) => c.args[0] === 'evenodd')).toBe(true);
  });
});

describe('Sews best text', () => {
  const ink = (over = {}) => inkObj(over);

  it('draws fillText in Fredoka while the font loads', () => {
    const r = render(scene([ink({ font: 'amitaclo', text: 'Hi' })]));
    const t = r.of('fillText').find((c) => c.args[0] === 'Hi');
    expect(t?.state.font).toContain('EM fredoka');
  });

  it('fills the letters in the text colour with no fillText once loaded', async () => {
    await ensureFont('caffeine_KOR');
    const r = render(scene([ink()]));
    expect(r.of('fillText').filter((c) => c.args[0] === 'AB')).toHaveLength(0);
    const fills = r.of('fill').filter((c) => c.state.fillStyle === 'rgb(10,20,30)');
    expect(fills.length).toBeGreaterThan(0);
  });

  it('draws a multicolour font in its own colours, as the planner sews it (#68)', async () => {
    const o = ink({ font: 'kum_tsoan_AGS', text: 'A' });
    await ensureFont(o.font);
    const styles = (x: TextObject) => {
      const r = render(scene([x]));
      return new Set(
        [...r.of('fill'), ...r.of('stroke')].map(
          (c) => `${String(c.state.fillStyle)} ${String(c.state.strokeStyle)}`,
        ),
      );
    };
    const colours = (x: TextObject) =>
      new Set(inkTextShape(x, inkFont(x.font)!).parts.map((p) => p.rgb.join()));
    // colour 1 in the text colour, the font's red and green as palette threads
    expect(colours(o)).toEqual(new Set(['10,20,30', '200,30,40', '150,205,90']));
    expect(colours({ ...o, fontColors: false })).toEqual(new Set(['10,20,30']));
    expect(styles(o).size).toBeGreaterThan(styles({ ...o, fontColors: false }).size);
  });

  it('fills letters with evenodd so counters stay open', async () => {
    // caffeine_KOR is all satin; this monogram font digitizes fills, whose A and B have counters
    const o = ink({ font: 'decadent_flowers_monogram' });
    await ensureFont(o.font);
    const parts = inkTextShape(o, inkFont(o.font)!).parts;
    expect(
      parts.some((p) => p.kind === 'area' && p.fillRule === 'evenodd' && p.rings.length > 1),
    ).toBe(true);
    const r = render(scene([o]));
    const fills = r.of('fill').filter((c) => c.state.fillStyle === 'rgb(10,20,30)');
    expect(fills.some((c) => c.args[0] === 'evenodd')).toBe(true);
    expect(fills.some((c) => c.args[0] === 'nonzero')).toBe(false);
  });

  it('strokes an outline in the outline colour', async () => {
    await ensureFont('caffeine_KOR');
    const r = render(scene([ink({ outline: true })]));
    expect(r.of('stroke').some((c) => c.state.strokeStyle === 'rgb(200,0,0)')).toBe(true);
  });

  it('strokes the outline at outlineW, filled or hollow, before the letters are filled', async () => {
    await ensureFont('caffeine_KOR');
    for (const filled of [true, false]) {
      const r = render(scene([ink({ outline: true, filled, outlineW: 1.5 })]));
      const strokes = r.of('stroke').filter((c) => c.state.strokeStyle === 'rgb(200,0,0)');
      expect(strokes.length).toBeGreaterThan(0);
      // the letters' areas at outlineW; their running stitches (#125) at 0.4 mm more
      expect(strokes.some((c) => c.state.lineWidth === 1.5)).toBe(true);
      for (const c of strokes) expect([1.5, 0.4 + 1.5]).toContain(c.state.lineWidth);
      if (filled) {
        const i = r.calls.findIndex(
          (c) => c.op === 'stroke' && c.state.strokeStyle === 'rgb(200,0,0)',
        );
        const j = r.calls.findIndex(
          (c) => c.op === 'fill' && c.state.fillStyle === 'rgb(10,20,30)',
        );
        expect(i).toBeLessThan(j);
      }
    }
  });

  it('Stitches: Outline draws a thin line round the letters in the text colour, not filled letters (#72)', async () => {
    await ensureFont('caffeine_KOR');
    const r = render(scene([ink({ stitch: 'outline' })]));
    expect(r.of('fill').filter((c) => c.state.fillStyle === 'rgb(10,20,30)')).toHaveLength(0);
    const lines = r.of('stroke').filter((c) => c.state.strokeStyle === 'rgb(10,20,30)');
    expect(lines.length).toBeGreaterThan(0);
    for (const c of lines) expect(c.state.lineWidth).toBe(0.4);
    // the other choices still draw the letters filled
    const auto = render(scene([ink({ stitch: 'satin' })]));
    expect(auto.of('fill').some((c) => c.state.fillStyle === 'rgb(10,20,30)')).toBe(true);
  });

  it("the outline and the shadow take in running stitches, as the planner's ink does (#125)", async () => {
    // Pacificlo's letters mix satins with running stitches
    const o = ink({
      font: 'pacificlo',
      text: 'E',
      outline: true,
      shadow: true,
      shadowColor: [7, 8, 9],
    });
    await ensureFont(o.font);
    const parts = inkTextShape(o, inkFont(o.font)!).parts;
    expect(parts.some((p) => p.kind === 'line' && p.from === 'stroke')).toBe(true);
    const r = render(scene([o]));
    // LINE_MM (0.4) plus outlineW (1.5): the runs' band; the areas' band is outlineW alone
    const wide = (rgb: string) =>
      r.of('stroke').filter((c) => c.state.strokeStyle === rgb && c.state.lineWidth === 0.4 + 1.5);
    expect(wide('rgb(200,0,0)').length).toBeGreaterThan(0);
    expect(wide('rgb(7,8,9)').length).toBeGreaterThan(0);
  });

  it('draws the shadow in the shadow colour', async () => {
    await ensureFont('caffeine_KOR');
    const r = render(scene([ink({ shadow: true, shadowColor: [7, 8, 9] })]));
    expect(r.of('fill').some((c) => c.state.fillStyle === 'rgb(7,8,9)')).toBe(true);
  });
});

describe('drawKnocker: letters clear the ink grown 0.7 mm, as the planner (#90)', () => {
  const word = (over: Partial<TextObject> = {}): TextObject => ({
    id: 2,
    type: 'text',
    x: 0,
    y: 0,
    rot: 0,
    text: 'HI',
    font: 'fredoka',
    size: 10,
    color: [0, 0, 0],
    arch: 0,
    filled: false,
    outline: true,
    outlineColor: [0, 0, 0],
    outlineW: 1.5,
    shadow: false,
    shadowColor: [0, 0, 0],
    clearUnder: 'letters',
    ...over,
  });

  it('grows a hollow outline by 0.7 mm each side (legacy font)', () => {
    const r = recordingContext(measure);
    drawKnocker(r.ctx, word(), measure);
    const strokes = r.of('strokeText');
    expect(strokes.length).toBeGreaterThan(0);
    // the letters are drawn at size / 100 per font unit: (1.5 + 1.4) mm is 29 units
    for (const c of strokes) expect(c.state.lineWidth).toBeCloseTo(29);
  });

  it('grows a hollow outline by 0.7 mm each side (Sews best font)', async () => {
    await ensureFont('caffeine_KOR');
    const r = recordingContext(measure);
    drawKnocker(
      r.ctx,
      inkObj({ filled: false, outline: true, outlineW: 1.5, clearUnder: 'letters' }),
      measure,
    );
    const strokes = r.of('stroke');
    expect(strokes.length).toBeGreaterThan(0);
    // the areas' band at 1.5 + 1.4; a running stitch's (#125) 0.4 mm wider
    expect(strokes.some((c) => Math.abs((c.state.lineWidth as number) - 2.9) < 1e-9)).toBe(true);
    for (const c of strokes)
      expect([2.9, 3.3].some((w) => Math.abs((c.state.lineWidth as number) - w) < 1e-9)).toBe(true);
  });

  it('grows a filled shadow too', () => {
    const r = recordingContext(measure);
    drawKnocker(r.ctx, word({ filled: true, outline: false, shadow: true }), measure);
    // the shadow and the letters each get a 1.4 mm grow stroke
    const grows = r
      .of('strokeText')
      .filter((c) => Math.abs((c.state.lineWidth as number) - 14) < 1e-9);
    expect(grows.length).toBe(r.of('fillText').length);
    expect(grows.length).toBeGreaterThan(0);
  });
});

describe('deviceRect', () => {
  const m = { a: 2, b: 0, c: 0, d: 2, e: 100, f: 50 };
  it('maps a mm box to padded whole device pixels', () => {
    expect(deviceRect([-1.2, -1, 3.1, 2], m, 500, 500)).toEqual([93, 44, 18, 14]);
  });
  it('is clipped to the canvas, and null when wholly off it', () => {
    expect(deviceRect([-100, -100, 0, 0], m, 500, 500)).toEqual([0, 0, 104, 54]);
    expect(deviceRect([300, 300, 310, 310], m, 500, 500)).toBeNull();
  });
});

describe("tracedGone (I2: the planner's true-area rule)", () => {
  const word: TextObject = {
    id: 2,
    type: 'text',
    x: -8,
    y: -8,
    rot: 0,
    text: 'HI',
    font: 'fredoka',
    size: 10,
    color: [0, 0, 0],
    arch: 0,
    filled: true,
    outline: false,
    outlineColor: [0, 0, 0],
    outlineW: 1.5,
    shadow: false,
    shadowColor: [0, 0, 0],
    clearUnder: 'box',
  };
  // the word's padded box is 13.4 x 12.4 mm (166 mm2); an L of arms 6 mm wide in a 30 x 30 frame
  // has a bounding box of 900 mm2 (more than 3 boxes) but a true area of 324 mm2 (fewer), and the
  // box covers 111 mm2 of it (over 30%)
  const L = (over: Partial<ShapeObject> = {}) =>
    shape({
      kind: 'custom',
      traced: true,
      w: 30,
      h: 30,
      rings: [
        [
          [-0.5, -0.5],
          [0.5, -0.5],
          [0.5, -0.3],
          [-0.3, -0.3],
          [-0.3, 0.5],
          [-0.5, 0.5],
        ],
      ],
      ...over,
    });

  it('drops a concave shape by its true area, where its bounding box is more than 3 boxes', () => {
    expect(tracedGone(L(), [word], deps)).toBe(true);
  });

  it('keeps it when the box covers under 30% of its true area', () => {
    expect(tracedGone(L(), [{ ...word, x: 12, y: 12 }], deps)).toBe(false);
  });

  it('a kept traced shape is drawn, cut and copied in its own box only (#89)', () => {
    const scratch = recordingContext(deps.measure);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) =>
      tag === 'canvas'
        ? { width: 0, height: 0, getContext: () => scratch.ctx }
        : document.createElementNS('http://www.w3.org/1999/xhtml', tag)) as never);
    const board = recordingContext(deps.measure);
    const c = new Proxy(board.ctx, {
      get: (t, k) =>
        k === 'canvas'
          ? { width: 800, height: 600 }
          : k === 'getTransform'
            ? () => ({ a: 2, b: 0, c: 0, d: 2, e: 400, f: 300 })
            : Reflect.get(t, k),
    });
    // the 30 mm L at the centre is 60 px on the board, from (370, 270); 4 px of padding round it
    drawKnockedShape(c, L(), deps, [{ ...word, x: 12, y: 12 }]);
    expect(scratch.of('clearRect').map((k) => k.args)).toEqual([[366, 266, 68, 68]]);
    expect(scratch.of('rect').map((k) => k.args)).toEqual([[366, 266, 68, 68]]);
    const copied = board.of('drawImage');
    expect(copied).toHaveLength(1);
    expect(copied[0]!.args.slice(1)).toEqual([366, 266, 68, 68, 366, 266, 68, 68]);
  });

  it('judges a smooth shape by its curves, as the planner sews it, not its raw points (#89)', () => {
    // a 30 mm diamond's points enclose 450 mm2 (under 3 boxes, covered 37%): gone; smoothed, its
    // curves enclose about 615 mm2 (over 3 boxes, covered 27%): kept
    const diamond = (smooth: boolean) =>
      shape({
        kind: 'custom',
        traced: true,
        smooth,
        w: 30,
        h: 30,
        pts: [
          [0, -0.5],
          [0.5, 0],
          [0, 0.5],
          [-0.5, 0],
        ],
      });
    const mid = { ...word, x: 0, y: 0 };
    expect(tracedGone(diamond(false), [mid], deps)).toBe(true);
    expect(tracedGone(diamond(true), [mid], deps)).toBe(false);
  });

  it('reads the mirror and the turn of the shape', () => {
    // flipped, the L's arms reach the right: the word at the left no longer covers them
    expect(tracedGone(L({ flip: true }), [word], deps)).toBe(false);
    expect(tracedGone(L({ flip: true }), [{ ...word, x: 8 }], deps)).toBe(true);
  });
});
