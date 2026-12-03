// Ported from legacy/Embroidery-Maker.html SH, SHAPE_CATS, BASIC_OLD, libBox, shapePath, roundRectPath, customPath, bandPath (the original MVP, GPL-3.0-or-later)
import type { ShapeObject } from '../doc/model';
import { strings } from '../strings';
import { SHAPE_BOXES } from './shapeBoxes.generated';

export type FillRule = 'evenodd' | 'nonzero';

export interface LibShape {
  d: string;
  rule?: FillRule;
  cat: string;
  name: string;
}

type Pt2 = [number, number];
type LibEntry = [cat: string, d: string, rule?: FillRule];

// All library shapes are drawn in a 100 x 100 box. The path text is kept exactly as legacy built it.
export const SH: Record<string, LibShape> = (() => {
  const f = (v: number) => +v.toFixed(2);
  const POLY = (pts: Pt2[]) => 'M' + pts.map((p) => f(p[0]) + ',' + f(p[1])).join('L') + 'Z';
  const C = (cx: number, cy: number, r: number) =>
    `M${f(cx - r)},${f(cy)}a${f(r)},${f(r)} 0 1,0 ${f(2 * r)},0a${f(r)},${f(r)} 0 1,0 ${f(-2 * r)},0Z`;
  const E = (cx: number, cy: number, rx: number, ry: number, rot = 0) => {
    const a = (rot * Math.PI) / 180,
      dx = rx * Math.cos(a),
      dy = rx * Math.sin(a);
    return `M${f(cx - dx)},${f(cy - dy)}A${f(rx)},${f(ry)} ${rot} 1,0 ${f(cx + dx)},${f(cy + dy)}A${f(rx)},${f(ry)} ${rot} 1,0 ${f(cx - dx)},${f(cy - dy)}Z`;
  };
  const RECT = (x: number, y: number, w: number, h: number) =>
    POLY([
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ]);
  const RR = (x: number, y: number, w: number, h: number, r: number) =>
    `M${x + r},${y}H${x + w - r}A${r},${r} 0 0,1 ${x + w},${y + r}V${y + h - r}A${r},${r} 0 0,1 ${x + w - r},${y + h}H${x + r}A${r},${r} 0 0,1 ${x},${y + h - r}V${y + r}A${r},${r} 0 0,1 ${x + r},${y}Z`;
  const REG = (n: number, r: number, rot = -90, cx = 50, cy = 50) =>
    POLY(
      Array.from({ length: n }, (_, i): Pt2 => {
        const a = ((rot + (i * 360) / n) * Math.PI) / 180;
        return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
      }),
    );
  const STAR = (n: number, r1: number, r2: number, cx = 50, cy = 50, rot = -90) =>
    POLY(
      Array.from({ length: 2 * n }, (_, i): Pt2 => {
        const r = i % 2 ? r2 : r1,
          a = ((rot + (i * 180) / n) * Math.PI) / 180;
        return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
      }),
    );
  const ROTRECT = (cx: number, cy: number, w: number, h: number, deg: number) => {
    const a = (deg * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a);
    return POLY(
      (
        [
          [-w / 2, -h / 2],
          [w / 2, -h / 2],
          [w / 2, h / 2],
          [-w / 2, h / 2],
        ] as Pt2[]
      ).map(([x, y]): Pt2 => [cx + x * c - y * s, cy + x * s + y * c]),
    );
  };
  const SCALLOP = (n: number, R: number, cx = 50, cy = 50) => {
    const pts = Array.from({ length: n }, (_, i): Pt2 => {
      const a = ((-90 + (i * 360) / n) * Math.PI) / 180;
      return [cx + R * Math.cos(a), cy + R * Math.sin(a)];
    });
    const [p0, p1] = [pts[0]!, pts[1]!];
    const r = (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 2) * 1.05;
    return (
      'M' +
      f(p0[0]) +
      ',' +
      f(p0[1]) +
      pts
        .map((_, i) => {
          const q = pts[(i + 1) % n]!;
          return `A${f(r)},${f(r)} 0 0,1 ${f(q[0])},${f(q[1])}`;
        })
        .join('') +
      'Z'
    );
  };
  const heart = (s = 1, cx = 50, cy = 50) => {
    const P = (x: number, y: number) => f(cx + x * 100 * s) + ',' + f(cy + y * 100 * s);
    return `M${P(0, 0.5)}C${P(-0.1, 0.35)} ${P(-0.5, 0.1)} ${P(-0.5, -0.15)}C${P(-0.5, -0.42)} ${P(-0.15, -0.55)} ${P(0, -0.3)}C${P(0.15, -0.55)} ${P(0.5, -0.42)} ${P(0.5, -0.15)}C${P(0.5, 0.1)} ${P(0.1, 0.35)} ${P(0, 0.5)}Z`;
  };
  const snowflake = () => {
    let d = '';
    for (let k = 0; k < 3; k++) d += ROTRECT(50, 50, 94, 8, k * 60);
    for (let k = 0; k < 6; k++) {
      const a = (k * 60 * Math.PI) / 180,
        bx = 50 + 30 * Math.cos(a),
        by = 50 + 30 * Math.sin(a);
      d += ROTRECT(bx + 6 * Math.cos(a + 0.9), by + 6 * Math.sin(a + 0.9), 18, 6, k * 60 + 50);
      d += ROTRECT(bx + 6 * Math.cos(a - 0.9), by + 6 * Math.sin(a - 0.9), 18, 6, k * 60 - 50);
    }
    return d + C(50, 50, 9);
  };
  const sun = () => {
    let d = C(50, 50, 25);
    for (let i = 0; i < 12; i++) {
      const a = (i * 30 * Math.PI) / 180,
        b = 0.16;
      d += POLY([
        [50 + 31 * Math.cos(a - b), 50 + 31 * Math.sin(a - b)],
        [50 + 48 * Math.cos(a), 50 + 48 * Math.sin(a)],
        [50 + 31 * Math.cos(a + b), 50 + 31 * Math.sin(a + b)],
      ]);
    }
    return d;
  };
  const flower = () => {
    let d = '';
    for (let i = 0; i < 6; i++) {
      const a = ((i * 60 - 90) * Math.PI) / 180;
      d += C(50 + 27 * Math.cos(a), 50 + 27 * Math.sin(a), 18);
    }
    return d + C(50, 50, 15);
  };
  const daisy = () => {
    let d = '';
    for (let i = 0; i < 8; i++) {
      const deg = i * 45,
        a = (deg * Math.PI) / 180;
      d += E(50 + 28 * Math.cos(a), 50 + 28 * Math.sin(a), 20, 9, deg);
    }
    return d + C(50, 50, 13);
  };
  const L: Record<string, LibEntry> = {
    pentagon: ['basic', REG(5, 48, -90, 50, 53)],
    hexagon: ['basic', REG(6, 48, 0)],
    octagon: ['basic', REG(8, 48, 22.5)],
    star6: ['basic', STAR(6, 48, 27)],
    sparkle: ['basic', STAR(4, 48, 13)],
    burst: ['basic', STAR(16, 48, 38)],
    semicircle: ['basic', 'M2,74A48,48 0 0,1 98,74Z'],
    arch: ['basic', 'M14,96V48A36,36 0 0,1 86,48V96Z'],
    cross: [
      'basic',
      POLY([
        [36, 6],
        [64, 6],
        [64, 36],
        [94, 36],
        [94, 64],
        [64, 64],
        [64, 94],
        [36, 94],
        [36, 64],
        [6, 64],
        [6, 36],
        [36, 36],
      ]),
    ],
    tree: [
      'holiday',
      POLY([
        [50, 3],
        [76, 34],
        [65, 34],
        [87, 62],
        [73, 62],
        [94, 88],
        [56, 88],
        [56, 98],
        [44, 98],
        [44, 88],
        [6, 88],
        [27, 62],
        [13, 62],
        [35, 34],
        [24, 34],
      ]),
    ],
    snowflake: ['holiday', snowflake()],
    ornament: ['holiday', C(50, 58, 38) + RECT(40, 8, 20, 14)],
    candycane: [
      'holiday',
      'M30,98L30,32A20,20 0 0,1 70,32L70,44L58,44L58,32A8,8 0 0,0 42,32L42,98Z',
    ],
    gift: [
      'holiday',
      RECT(12, 42, 76, 54) + RECT(7, 29, 86, 15) + E(37, 21, 13, 8, 20) + E(63, 21, 13, 8, -20),
    ],
    stocking: ['holiday', 'M34,4L68,4L68,56L86,70C96,78 94,96 77,96L52,96C40,96 34,88 34,76Z'],
    mitten: [
      'holiday',
      'M28,96L28,40C28,18 44,8 58,10C72,12 76,26 74,40L80,34C87,28 96,34 92,43L76,68L76,96Z',
    ],
    bell: [
      'holiday',
      'M50,6C60,6 64,13 64,20C80,26 82,46 82,62L92,80L8,80L18,62C18,46 20,26 36,20C36,13 40,6 50,6Z' +
        C(50, 88, 8),
    ],
    gingerbread: [
      'holiday',
      C(50, 19, 15) +
        RR(30, 32, 40, 40, 10) +
        RR(8, 37, 84, 14, 7) +
        POLY([
          [31, 64],
          [47, 64],
          [41, 98],
          [23, 95],
        ]) +
        POLY([
          [53, 64],
          [69, 64],
          [77, 95],
          [59, 98],
        ]),
    ],
    pumpkin: [
      'holiday',
      E(50, 60, 22, 34) + E(31, 61, 22, 30) + E(69, 61, 22, 30) + 'M46,30L46,12Q50,6 56,10L54,30Z',
    ],
    ghost: [
      'holiday',
      'M18,96L18,44A32,32 0 0,1 82,44L82,96L71,86L61,96L50,86L39,96L29,86Z' +
        E(38, 44, 6, 9) +
        E(62, 44, 6, 9),
      'evenodd',
    ],
    bat: [
      'holiday',
      POLY([
        [50, 42],
        [55, 30],
        [58, 41],
        [70, 33],
        [98, 37],
        [88, 49],
        [83, 63],
        [72, 57],
        [62, 67],
        [50, 59],
        [38, 67],
        [28, 57],
        [17, 63],
        [12, 49],
        [2, 37],
        [30, 33],
        [42, 41],
        [45, 30],
      ]),
    ],
    egg: ['holiday', 'M50,4C76,4 90,48 90,64C90,85 73,98 50,98C27,98 10,85 10,64C10,48 24,4 50,4Z'],
    shamrock: [
      'holiday',
      C(50, 29, 18) +
        C(30, 52, 18) +
        C(70, 52, 18) +
        POLY([
          [47, 55],
          [53, 55],
          [62, 96],
          [55, 97],
        ]),
    ],
    flower: ['nature', flower()],
    daisy: ['nature', daisy()],
    tulip: [
      'nature',
      'M30,18L40,30L50,12L60,30L70,18C75,40 70,58 50,62C30,58 25,40 30,18Z' +
        RECT(47, 60, 6, 38) +
        E(36, 82, 14, 6, -35),
    ],
    leaf: ['nature', 'M50,97C18,72 12,40 50,3C88,40 82,72 50,97Z'],
    sun: ['nature', sun()],
    moon: ['nature', 'M62,6A44,44 0 1,0 62,94A56,56 0 0,1 62,6Z'],
    cloud: [
      'nature',
      'M24,76A16,16 0 0,1 21,45A21,21 0 0,1 50,28A23,23 0 0,1 83,42A17,17 0 0,1 80,76Z',
    ],
    drop: ['nature', 'M50,4C62,28 82,46 82,66A32,32 0 0,1 18,66C18,46 38,28 50,4Z'],
    paw: [
      'nature',
      E(50, 68, 22, 19) +
        E(23, 42, 9, 11, -20) +
        E(39, 23, 9, 11, -8) +
        E(61, 23, 9, 11, 8) +
        E(77, 42, 9, 11, 20),
    ],
    butterfly: [
      'nature',
      E(31, 32, 22, 15, -35) +
        E(69, 32, 22, 15, 35) +
        E(34, 66, 16, 12, 35) +
        E(66, 66, 16, 12, -35) +
        E(50, 50, 5, 30),
    ],
    bird: [
      'nature',
      'M8,58C18,40 40,36 54,44L70,30C78,25 90,29 93,37L81,40C85,57 72,77 46,78C30,78 17,71 8,58Z',
    ],
    fish: [
      'nature',
      'M6,50C22,24 60,22 78,44L96,26L96,74L78,56C60,78 22,76 6,50Z' + C(26, 46, 4),
      'evenodd',
    ],
    apple: [
      'nature',
      'M50,27C62,15 92,19 92,51C92,79 72,98 58,94C54,93 46,93 42,94C28,98 8,79 8,51C8,19 38,15 50,27Z' +
        RECT(47, 6, 6, 20) +
        E(65, 14, 11, 5, -30),
    ],
    mushroom: [
      'nature',
      'M6,56C6,24 30,8 50,8C70,8 94,24 94,56Z' + 'M36,56L64,56L68,92C68,97 32,97 32,92Z',
    ],
    roundtree: ['nature', C(50, 38, 32) + RECT(44, 62, 12, 34)],
    mountain: [
      'nature',
      POLY([
        [2, 92],
        [34, 30],
        [50, 52],
        [66, 20],
        [98, 92],
      ]),
    ],
    ring: ['frames', C(50, 50, 48) + C(50, 50, 38), 'evenodd'],
    patch: ['frames', C(50, 50, 48) + C(50, 50, 42) + C(50, 50, 37), 'evenodd'],
    squareframe: ['frames', RECT(2, 2, 96, 96) + RECT(12, 12, 76, 76), 'evenodd'],
    roundframe: ['frames', RR(2, 2, 96, 96, 18) + RR(11, 11, 78, 78, 11), 'evenodd'],
    ovalframe: ['frames', E(50, 50, 48, 34) + E(50, 50, 40, 26), 'evenodd'],
    heartframe: ['frames', heart(0.96, 50, 52) + heart(0.74, 50, 51), 'evenodd'],
    scallop: ['frames', SCALLOP(16, 41)],
    scallopframe: ['frames', SCALLOP(16, 41) + C(50, 50, 33), 'evenodd'],
    shield: ['frames', 'M50,4L90,16C90,56 76,82 50,96C24,82 10,56 10,16Z'],
    seal: ['frames', STAR(24, 48, 42)],
    ribbon: [
      'frames',
      RECT(14, 32, 72, 30) +
        POLY([
          [20, 40],
          [0, 40],
          [8, 53],
          [0, 66],
          [20, 66],
        ]) +
        POLY([
          [80, 40],
          [100, 40],
          [92, 53],
          [100, 66],
          [80, 66],
        ]),
    ],
    archbanner: ['frames', 'M4,44Q50,14 96,44L96,66Q50,36 4,66Z'],
    tag: ['frames', 'M8,30L70,30L94,50L70,70L8,70Z' + C(76, 50, 5), 'evenodd'],
    ticket: ['frames', 'M8,24L92,24L92,40A10,10 0 0,0 92,60L92,76L8,76L8,60A10,10 0 0,0 8,40Z'],
    arrow: [
      'symbols',
      POLY([
        [4, 38],
        [58, 38],
        [58, 16],
        [96, 50],
        [58, 84],
        [58, 62],
        [4, 62],
      ]),
    ],
    check: [
      'symbols',
      POLY([
        [5, 52],
        [20, 37],
        [40, 57],
        [80, 15],
        [95, 30],
        [40, 86],
      ]),
    ],
    medcross: [
      'symbols',
      'M38,6H62A4,4 0 0,1 66,10V34H90A4,4 0 0,1 94,38V62A4,4 0 0,1 90,66H66V90A4,4 0 0,1 62,94H38A4,4 0 0,1 34,90V66H10A4,4 0 0,1 6,62V38A4,4 0 0,1 10,34H34V10A4,4 0 0,1 38,6Z',
    ],
    speech: [
      'symbols',
      'M14,12L86,12Q94,12 94,20L94,62Q94,70 86,70L42,70L22,92L26,70L14,70Q6,70 6,62L6,20Q6,12 14,12Z',
    ],
    lightning: [
      'symbols',
      POLY([
        [60, 2],
        [18, 56],
        [46, 56],
        [38, 98],
        [82, 40],
        [54, 40],
        [68, 2],
      ]),
    ],
    crown: [
      'symbols',
      POLY([
        [8, 76],
        [8, 28],
        [29, 50],
        [50, 16],
        [71, 50],
        [92, 28],
        [92, 76],
      ]) + RECT(8, 80, 84, 12),
    ],
    note: [
      'symbols',
      E(30, 80, 15, 11, -20) +
        RECT(37, 14, 8, 66) +
        POLY([
          [37, 14],
          [80, 24],
          [80, 40],
          [45, 31],
        ]),
    ],
    house: [
      'symbols',
      POLY([
        [50, 6],
        [96, 46],
        [84, 46],
        [84, 94],
        [16, 94],
        [16, 46],
        [4, 46],
      ]) + RECT(42, 64, 16, 30),
      'evenodd',
    ],
    smile: [
      'symbols',
      C(50, 50, 47) + E(35, 38, 6, 8) + E(65, 38, 6, 8) + 'M27,58Q50,84 73,58Q50,70 27,58Z',
      'evenodd',
    ],
    catface: ['symbols', 'M10,52L15,8L40,27L60,27L85,8L90,52C90,79 72,94 50,94C28,94 10,79 10,52Z'],
    bone: [
      'symbols',
      RR(18, 40, 64, 20, 4) + C(18, 38, 12) + C(18, 62, 12) + C(82, 38, 12) + C(82, 62, 12),
    ],
    button: [
      'symbols',
      C(50, 50, 47) + C(38, 38, 7) + C(62, 38, 7) + C(38, 62, 7) + C(62, 62, 7),
      'evenodd',
    ],
    pin: [
      'symbols',
      'M50,98C40,80 16,62 16,38A34,34 0 0,1 84,38C84,62 60,80 50,98Z' + C(50, 37, 12),
      'evenodd',
    ],
  };
  const lib: Record<string, LibShape> = {};
  const nameOf = strings.shapes as Record<string, string>;
  for (const [k, [cat, d, rule]] of Object.entries(L))
    lib[k] = { name: nameOf[k] ?? k, cat, d, rule: rule || 'nonzero' };
  return lib;
})();

export const SHAPE_CATS: readonly (readonly [string, string])[] = [
  ['basic', strings.shapeCats.basic],
  ['holiday', strings.shapeCats.holiday],
  ['nature', strings.shapeCats.nature],
  ['frames', strings.shapeCats.frames],
  ['symbols', strings.shapeCats.symbols],
];

// The simple shapes drawn by code (Task 4's shapePath), in their legacy order.
export const BASIC_OLD: readonly (readonly [string, string])[] = [
  ['heart', strings.shapes.heart],
  ['star', strings.shapes.star],
  ['circle', strings.shapes.circle],
  ['square', strings.shapes.square],
  ['rounded', strings.shapes.rounded],
  ['triangle', strings.shapes.triangle],
  ['diamond', strings.shapes.diamond],
  ['banner', strings.shapes.banner],
];

export const SHAPE_KINDS: readonly string[] = [...BASIC_OLD.map(([k]) => k), ...Object.keys(SH)];

export type Box4 = [number, number, number, number];

/** Tight bounds of a library shape in its 100 x 100 box (generated; see scripts/gen-shape-boxes.ts). */
export function libBox(kind: string): Box4 {
  return SHAPE_BOXES[kind] ?? [0, 0, 100, 100];
}

/** x' = sx * x + tx, y' = sy * y + ty: how a library shape's own box maps onto its w by h. */
export interface PathMap {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
}

/** The map that centres a library shape's tight box on the origin at w by h. */
export const libMap = (kind: string, w: number, h: number): PathMap => {
  const [x0, y0, x1, y1] = libBox(kind);
  const sx = w / (x1 - x0);
  const sy = h / (y1 - y0);
  return { sx, sy, tx: -sx * x0 - w / 2, ty: -sy * y0 - h / 2 };
};

/** The drawing calls shapePath uses, so a 2D context or a Path2D can take it. */
export interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void;
  arcTo(x1: number, y1: number, x2: number, y2: number, r: number): void;
  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rot: number,
    start: number,
    end: number,
  ): void;
  rect(x: number, y: number, w: number, h: number): void;
  closePath(): void;
}

function roundRectPath(c: PathSink, x: number, y: number, w: number, h: number, r0: number) {
  const r = Math.min(r0, w / 2, h / 2);
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** The fill rule for a code-drawn shape: rings with holes and bands cut out their middle. */
export function codeFillRule(o: ShapeObject): FillRule {
  return o.rings || o.kind === 'band' ? 'evenodd' : 'nonzero';
}

/** Whether `shapePath` draws this kind (the simple shapes drawn by code, and the pen's `custom`). */
export function isCodeShape(kind: string): boolean {
  return kind === 'custom' || kind === 'band' || BASIC_OLD.some(([k]) => k === kind);
}

/**
 * The outline of a shape drawn by code, centred on the origin and w by h big (legacy `shapePath`
 * and `customPath`). Library shapes (`SH`) are not drawn here; they come from their path text.
 * The caller starts the path (`beginPath`) and fills or strokes it.
 */
export function shapePath(o: ShapeObject, c: PathSink): void {
  const { kind, w, h } = o;
  const P = (x: number, y: number): [number, number] => [x * w, y * h];
  const poly = (pts: readonly (readonly [number, number])[]) => {
    pts.forEach((p, i) => (i ? c.lineTo(...P(p[0], p[1])) : c.moveTo(...P(p[0], p[1]))));
  };
  switch (kind) {
    case 'circle':
      c.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      break;
    case 'square':
      c.rect(-w / 2, -h / 2, w, h);
      break;
    case 'rounded':
      roundRectPath(c, -w / 2, -h / 2, w, h, Math.min(w, h) * 0.2);
      break;
    case 'triangle':
      poly([
        [0, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ]);
      break;
    case 'diamond':
      poly([
        [0, -0.5],
        [0.5, 0],
        [0, 0.5],
        [-0.5, 0],
      ]);
      break;
    case 'banner':
      poly([
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.38, 0],
        [0.5, 0.5],
        [-0.5, 0.5],
        [-0.38, 0],
      ]);
      break;
    case 'star': {
      const pts: [number, number][] = [];
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 0.2 : 0.5;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        pts.push([r * Math.cos(a), r * Math.sin(a) + 0.05]);
      }
      poly(pts);
      break;
    }
    case 'heart':
      c.moveTo(...P(0, 0.5));
      c.bezierCurveTo(...P(-0.1, 0.35), ...P(-0.5, 0.1), ...P(-0.5, -0.15));
      c.bezierCurveTo(...P(-0.5, -0.42), ...P(-0.15, -0.55), ...P(0, -0.3));
      c.bezierCurveTo(...P(0.15, -0.55), ...P(0.5, -0.42), ...P(0.5, -0.15));
      c.bezierCurveTo(...P(0.5, 0.1), ...P(0.1, 0.35), ...P(0, 0.5));
      break;
    case 'custom':
      if (o.rings) o.rings.forEach((ring) => customRing(o, ring, c));
      else customRing(o, o.pts ?? [], c);
      return;
    case 'band': {
      // A ring: the outer ellipse and a smaller one, filled evenodd so the middle is a hole.
      const r = o.inner || 0.75;
      c.moveTo(w / 2, 0);
      c.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      c.moveTo((w / 2) * r, 0);
      c.ellipse(0, 0, (w / 2) * r, (h / 2) * r, 0, 0, Math.PI * 2);
      return;
    }
  }
  c.closePath();
}

// A shape drawn with the pen: points from -0.5..0.5, optionally smoothed into curves.
function customRing(
  o: ShapeObject,
  src: readonly (readonly [number, number])[],
  p: PathSink,
): void {
  const pts = src.map(([x, y]): [number, number] => [x * o.w, y * o.h]);
  const n = pts.length;
  if (!n) return;
  if (!o.smooth || n < 3) {
    pts.forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1])));
    p.closePath();
    return;
  }
  const at = (i: number): [number, number] => pts[((i % n) + n) % n]!;
  p.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 0; i < n; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    p.bezierCurveTo(
      p1[0] + (p2[0] - p0[0]) / 6,
      p1[1] + (p2[1] - p0[1]) / 6,
      p2[0] - (p3[0] - p1[0]) / 6,
      p2[1] - (p3[1] - p1[1]) / 6,
      p2[0],
      p2[1],
    );
  }
  p.closePath();
}
