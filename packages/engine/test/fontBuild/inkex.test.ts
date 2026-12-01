import { describe, expect, it } from 'vitest';
import {
  composeInk,
  correctionTransform,
  formatInkTransform,
  InkPath,
  invertInk,
  parseInkTransform,
  pyFormatG6,
  superpathToD,
  type Superpath,
} from '../../scripts/fonts/inkex';

// Expected values come from Python inkex 1.4.1 (Python is never run by these tests).

function expectClose(actual: number[], expected: number[], tol = 1e-12): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((v, i) => expect(Math.abs(v - expected[i]!)).toBeLessThanOrEqual(tol));
}

describe('pyFormatG6', () => {
  it.each([
    [10.03125, '10.0312'],
    [10.09375, '10.0938'],
    [1.2345678e-5, '1.23457e-05'],
    [-0, '-0'],
    [1234567, '1.23457e+06'],
    [123456.5, '123456'],
    [100, '100'],
    [0.1, '0.1'],
    [2.5e-5, '2.5e-05'],
  ])('formats %s as %s', (x, s) => {
    expect(pyFormatG6(x)).toBe(s);
  });

  it.each([
    [0, '0'],
    [-10.03125, '-10.0312'],
    [-10.09375, '-10.0938'],
    [999999.5, '1e+06'],
    [0.0001, '0.0001'],
    [0.00001, '1e-05'],
    [123456, '123456'],
    [1e100, '1e+100'],
    [3.7795275590551185, '3.77953'],
    [0.30000000000000004, '0.3'],
    [Infinity, 'inf'],
    [-Infinity, '-inf'],
    [NaN, 'nan'],
  ])('formats %s as %s like Python', (x, s) => {
    expect(pyFormatG6(x)).toBe(s);
  });
});

describe('inkex transforms', () => {
  it('round-trips a viewBox scale through its .6g string', () => {
    const scale = parseInkTransform('scale(3.779528)');
    expect(formatInkTransform(invertInk(scale))).toBe('scale(0.264583, 0.264583)');
    expect(Math.abs(correctionTransform(scale)[0] - 3.77953232067064)).toBeLessThanOrEqual(1e-12);
    expect(formatInkTransform(parseInkTransform('translate(10.03125, 0)'))).toBe(
      'translate(10.0312, 0)',
    );
  });

  it('parses the empty string as identity and prints identity as the empty string', () => {
    expect(parseInkTransform('')).toEqual([1, 0, 0, 1, 0, 0]);
    expect(formatInkTransform(parseInkTransform(''))).toBe('');
  });

  it('prints rotate and matrix forms', () => {
    expect(formatInkTransform(parseInkTransform('rotate(30)'))).toBe('rotate(30)');
    expect(formatInkTransform(parseInkTransform('matrix(1 2 3 4 5 6)'))).toBe(
      'matrix(1 2 3 4 5 6)',
    );
    expect(formatInkTransform(parseInkTransform('translate(5) scale(2)'))).toBe(
      'matrix(2 0 0 2 5 0)',
    );
  });

  it('composes left to right like inkex @ and inverts', () => {
    const m = composeInk(parseInkTransform('translate(5, 1)'), parseInkTransform('scale(2, 3)'));
    expectClose(m, [2, 0, 0, 3, 5, 1]);
    expectClose(composeInk(m, invertInk(m)), [1, 0, 0, 1, 0, 0]);
  });
});

describe('InkPath', () => {
  it('converts to absolute, keeping H and V', () => {
    expect(InkPath.parse('m 1 1 l 2 0 h 3 v 4 z').toAbsolute().toString()).toBe(
      'M 1 1 L 3 1 H 6 V 5 Z',
    );
  });

  it('transforms H and V into L', () => {
    expect(
      InkPath.parse('M 1 1 H 6 V 5').transform(parseInkTransform('translate(1,1)')).toString(),
    ).toBe('M 2 2 L 7 2 L 7 6');
  });

  it('keeps arcs as arcs under a transform', () => {
    const arc = InkPath.parse('M 0 0 A 5 5 0 0 1 10 0');
    expect(arc.transform(parseInkTransform('scale(2,1)')).toString()).toBe(
      'M 0 0 A 10 5 0 0 1 20 0',
    );
    expect(arc.transform(parseInkTransform('rotate(30)')).toString()).toBe(
      'M 0 0 A 5 5 0 0 1 8.66025 5',
    );
  });

  it('builds a superpath with arcs as cubics', () => {
    const sp = InkPath.parse('M 0 0 L 10 0 A 5 5 0 0 1 20 0').toSuperpath();
    expect(sp).toHaveLength(1);
    const nodes = sp[0]!;
    expect(nodes).toHaveLength(5);
    expectClose(nodes[1]!.flat(), [10, 0, 10, 0, 10, -1.7863279495408175]);
    expectClose(nodes[2]![1], [12.499999999999998, -4.330127018922192]);
    expectClose(nodes[4]![1], [20, -1.2246467991473533e-15]);
  });

  it('closes a superpath by repeating the first node and writes it back unchanged', () => {
    const d = 'M 0 0 L 10 0 L 10 10 Z';
    const sp = InkPath.parse(d).toSuperpath();
    expect(sp[0]).toHaveLength(4);
    expect(sp[0]![3]).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
    expect(superpathToD(sp)).toBe(d);
  });

  it('elevates quadratics, reflecting the T control point', () => {
    const sp = InkPath.parse('M 1 1 Q 3 5 5 1 T 9 1').toSuperpath();
    const d = superpathToD(sp).replace(/-?[\d.]+(?:e[+-]?\d+)?/g, (s) => pyFormatG6(Number(s)));
    expect(d).toBe(
      'M 1 1 C 2.33333 3.66667 3.66667 3.66667 5 1 C 6.33333 -1.66667 7.66667 -1.66667 9 1',
    );
  });

  it('computes the bounding box of a cubic', () => {
    expect(InkPath.parse('M 0 0 C 0 10 10 10 10 0').boundingBox()).toEqual([0, 0, 10, 7.5]);
  });
});

describe('InkPath, further inkex 1.4.1 behaviour', () => {
  it('writes shortest round-trip numbers and curves with handles as C', () => {
    const sp: Superpath = [
      [
        [
          [0.1, 0.2],
          [0.1, 0.2],
          [1 / 3, 0.2],
        ],
        [
          [2, 1],
          [2, 2],
          [2, 2],
        ],
        [
          [3, 3],
          [3, 3],
          [3, 3],
        ],
      ],
    ];
    expect(superpathToD(sp)).toBe('M 0.1 0.2 C 0.3333333333333333 0.2 2 1 2 2 L 3 3');
  });

  it('keeps relative commands relative under a transform', () => {
    expect(
      InkPath.parse('m 1 1 c 1 0 2 1 2 2 s 1 2 2 2 q 1 1 2 0 t 2 0 a 1 1 0 0 1 2 0 z')
        .transform(parseInkTransform('translate(3,4) scale(2)'))
        .toString(),
    ).toBe(G6_RELATIVE_TRANSFORMED);
  });

  it('transforms arcs with a rotated axis, a skewed matrix and a mirror', () => {
    const arc = InkPath.parse('M 0 0 A 5 3 20 1 0 10 2');
    expect(arc.transform(parseInkTransform('matrix(1 0.5 -0.3 2 4 5)')).toString()).toBe(
      'M 4 5 A 8.02701 4.01769 71.4654 1 0 13.4 14',
    );
    expect(arc.transform(parseInkTransform('scale(-1, 1)')).toString()).toBe(
      'M 0 0 A 5 3 -20 1 1 -10 2',
    );
  });

  it('prints skew, centred rotation and inverted matrices as matrix()', () => {
    expect(formatInkTransform(parseInkTransform('skewX(10)'))).toBe('matrix(1 0 0.176327 1 0 0)');
    expect(formatInkTransform(parseInkTransform('rotate(45, 10, 5)'))).toBe(
      'matrix(0.707107 0.707107 -0.707107 0.707107 6.46447 -5.6066)',
    );
    expect(formatInkTransform(invertInk(parseInkTransform('matrix(1 0.5 -0.3 2 4 5)')))).toBe(
      'matrix(0.930233 -0.232558 0.139535 0.465116 -4.4186 -1.39535)',
    );
  });

  it('bounds arcs, quadratics, smooth curves and relative commands', () => {
    expectClose(
      InkPath.parse('M 0 0 A 5 3 20 1 0 10 2 Q 15 8 12 -4 T 4 4 s 3 1 -2 2 h -3').boundingBox(),
      [-1, -8.5, 13.125, 13.197339380409778],
    );
  });

  it('splits a rotated arc into cubics', () => {
    const sp = InkPath.parse('M 0 0 A 5 3 20 1 0 10 2').toSuperpath();
    expectClose(
      sp.flat(3),
      [
        0, 0, 0, 0, 0.2850802737962825, 1.7806275075103182, 2.511069026528287, 3.6230884144255624,
        5.16554005950519, 4.153982621020944, 7.820011092482092, 4.684876827616325,
        9.897770226905317, 3.703165498132128, 9.80634497655452, 1.9612689953109066,
        9.80634497655452, 1.9612689953109066,
      ],
    );
  });

  it('reflects a relative t about the previous cubic handle (upstream quirk)', () => {
    const sp = InkPath.parse('M 0 0 q 2 4 4 0 t 4 0').toSuperpath();
    expectClose(
      sp.flat(3),
      [
        0, 0, 0, 0, 1.3333333333333333, 2.6666666666666665, 2.6666666666666665, 2.6666666666666665,
        4, 0, 4.888888888888889, -1.7777777777777777, 6.222222222222222, -1.7777777777777777, 8, 0,
        8, 0,
      ],
    );
  });

  it('stops parsing at a command with too few numbers', () => {
    expect(InkPath.parse('M 1 2 L 3 4 L 5 Z').toString()).toBe('M 1 2 L 3 4');
  });

  it('continues a subpath after Z without a new M (upstream quirk)', () => {
    const sp = InkPath.parse('M 0 0 L 1 0 Z L 0 1').toSuperpath();
    expect(sp).toHaveLength(1);
    expect(sp[0]!.map((n) => n[1])).toEqual([
      [0, 0],
      [1, 0],
      [0, 0],
      [0, 1],
    ]);
  });
});

// From inkex 1.4.1: str(Path('m 1 1 c 1 0 2 1 2 2 s 1 2 2 2 q 1 1 2 0 t 2 0 a 1 1 0 0 1 2 0 z')
//   .transform(Transform('translate(3,4) scale(2)')))
const G6_RELATIVE_TRANSFORMED = 'm 5 6 c 2 0 4 2 4 4 s 2 4 4 4 q 2 2 4 0 t 4 0 a 2 2 0 0 1 4 0 z';
