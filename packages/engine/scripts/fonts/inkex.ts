// Ported from inkex 1.4.1 inkex/paths/interfaces.py, inkex/paths/lines.py, inkex/paths/curves.py, inkex/paths/quadratic.py, inkex/paths/arc.py, inkex/paths/path.py, inkex/transforms.py, inkex/utils.py (GPL-2.0-or-later)
//
// Ink/Stitch loads lettering glyphs through inkex, which writes paths and transforms back to
// strings with "{:.6g}" and parses them again. The font builder reproduces that rounding, so
// this module emulates the parts of inkex it needs, value for value:
//
// - inkex 1.4 keeps a transform as three complex numbers (arg1, arg2, arg3) and applies it as
//   arg1 * p + arg2 * conj(p) + arg3. The helpers below repeat CPython's complex arithmetic
//   (a float is promoted to complex(x, 0.0) before it meets a complex), so results match to the
//   bit, signed zeros included. sin, cos, tan, acos and atan2 are correctly rounded (see below);
//   glibc is too, except for about one argument in a thousand, where the two differ by an ulp.
// - `InkMatrix` is the SVG hexad (a, b, c, d, e, f). Each matrix this module returns remembers
//   the complex triple it came from, so chaining parse, compose, invert and format here does
//   not add the hexad -> complex conversion error that inkex itself never makes.
// - Path commands keep their letters, relative or absolute, as in inkex; arcs stay arcs under
//   a transform and become cubics only in the superpath.

/** A point as a pair, the form inkex superpaths use. */
export type Pt2 = [number, number];
/** SVG matrix(a b c d e f): x' = a x + c y + e, y' = b x + d y + f. */
export type InkMatrix = [number, number, number, number, number, number];
/** inkex CubicSuperPath: subpaths of [handleIn, point, handleOut] nodes. */
export type Superpath = [Pt2, Pt2, Pt2][][];

// ---------------------------------------------------------------------------------------------
// Python '{:.6g}'

/** Bits of a finite non-zero double as |x| = m * 2^e. */
function exactParts(x: number): { m: bigint; e: number } {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(x));
  const hi = view.getUint32(0);
  const lo = view.getUint32(4);
  const biased = hi >>> 20;
  const frac = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  if (biased === 0) return { m: frac, e: -1074 };
  return { m: frac | (1n << 52n), e: biased - 1075 };
}

/** True when |x| equals digits * 10^exp10 exactly. */
function exactlyEquals(x: number, digits: bigint, exp10: number): boolean {
  const { m, e } = exactParts(x);
  // m * 2^e == digits * 10^exp10, cross-multiplied into integers.
  let left = m;
  let right = digits;
  if (e >= 0) left <<= BigInt(e);
  else right <<= BigInt(-e);
  if (exp10 >= 0) right *= 10n ** BigInt(exp10);
  else left *= 10n ** BigInt(-exp10);
  return left === right;
}

/**
 * Python's `'{:.6g}'.format(x)`. JS `toPrecision` rounds an exact tie up; Python rounds the
 * exact binary value half to even. A tie needs the double to equal a 7-significant-digit
 * decimal ending in 5, which is checked exactly with BigInt.
 */
export function pyFormatG6(x: number): string {
  if (Number.isNaN(x)) return 'nan';
  if (x === Infinity) return 'inf';
  if (x === -Infinity) return '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0' : '0';
  const sign = x < 0 ? '-' : '';
  const ax = Math.abs(x);
  const [mant5, expStr] = ax.toExponential(5).split('e') as [string, string];
  let mant = mant5;
  let exp = Number(expStr);
  // Tie check: |x| == d.dddddd5 * 10^E exactly, with the 6th digit even -> round down.
  const [mant7, exp7Str] = ax.toExponential(6).split('e') as [string, string];
  const digits7 = mant7.replace('.', '');
  if (digits7.endsWith('5')) {
    const exp7 = Number(exp7Str);
    if (exactlyEquals(ax, BigInt(digits7), exp7 - 6)) {
      const sixth = Number(digits7[5]);
      if (sixth % 2 === 0) {
        mant = `${digits7[0]}.${digits7.slice(1, 6)}`;
        exp = exp7;
      }
    }
  }
  const digits = mant.replace('.', ''); // 6 significant digits
  if (exp >= -4 && exp < 6) {
    let s: string;
    if (exp >= 0) {
      s = `${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}`;
    } else {
      s = `0.${'0'.repeat(-exp - 1)}${digits}`;
    }
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return sign + s;
  }
  let m = `${digits[0]}.${digits.slice(1)}`.replace(/0+$/, '').replace(/\.$/, '');
  if (m === '') m = '0';
  const ae = Math.abs(exp);
  return `${sign}${m}e${exp < 0 ? '-' : '+'}${ae < 10 ? '0' : ''}${ae}`;
}

// ---------------------------------------------------------------------------------------------
// Correctly rounded sin, cos, tan, acos and atan2.
//
// CPython calls glibc, whose results are correctly rounded in all but rare cases; V8's
// fdlibm-based Math functions are off by an ulp for a few percent of arguments. An ulp matters
// here: arc_to_path picks its number of cubics from int(|start - end| * 2 / pi), which flips
// for an arc of exactly 90 or 180 degrees. So these evaluate in double-double (about 106 bits)
// and round once.

type DD = readonly [number, number];
const SPLITTER = 134217729; // 2^27 + 1

function twoSum(a: number, b: number): DD {
  const s = a + b;
  const bb = s - a;
  return [s, a - (s - bb) + (b - bb)];
}

function quickTwoSum(a: number, b: number): DD {
  const s = a + b;
  return [s, b - (s - a)];
}

function splitD(a: number): DD {
  const t = SPLITTER * a;
  const hi = t - (t - a);
  return [hi, a - hi];
}

function twoProd(a: number, b: number): DD {
  const p = a * b;
  const [ah, al] = splitD(a);
  const [bh, bl] = splitD(b);
  return [p, ah * bh - p + ah * bl + al * bh + al * bl];
}

function ddAdd(a: DD, b: DD): DD {
  const [s, e0] = twoSum(a[0], b[0]);
  const [t, f] = twoSum(a[1], b[1]);
  const [s1, e1] = quickTwoSum(s, e0 + t);
  return quickTwoSum(s1, e1 + f);
}

const ddNeg = (a: DD): DD => [-a[0], -a[1]];

function ddMul(a: DD, b: DD): DD {
  const [p, e] = twoProd(a[0], b[0]);
  return quickTwoSum(p, e + (a[0] * b[1] + a[1] * b[0]));
}

function ddMulD(a: DD, b: number): DD {
  const [p, e] = twoProd(a[0], b);
  return quickTwoSum(p, e + a[1] * b);
}

function ddDiv(a: DD, b: DD): DD {
  const q1 = a[0] / b[0];
  let r = ddAdd(a, ddNeg(ddMulD(b, q1)));
  const q2 = r[0] / b[0];
  r = ddAdd(r, ddNeg(ddMulD(b, q2)));
  const q3 = r[0] / b[0];
  return ddAdd(quickTwoSum(q1, q2), [q3, 0]);
}

/** Round a double-double to the nearest double. */
const ddRound = (a: DD): number => a[0] + a[1];

// pi/2 as three doubles and pi as two (exact splits).
const PIO2_1 = 1.5707963267948966;
const PIO2_2 = 6.123233995736766e-17;
const PIO2_3 = -1.4973849048591698e-33;
const PI_DD: DD = [3.141592653589793, 1.2246467991473532e-16];

/** 1/n! for n = 0..31 in double-double. */
const INV_FACT: DD[] = (() => {
  const out: DD[] = [[1, 0]];
  for (let n = 1; n <= 31; n++) out.push(ddDiv(out[n - 1]!, [n, 0]));
  return out;
})();

/** sin and cos of a reduced argument, |r| <= pi/4 (Taylor series in double-double). */
function sinCosReduced(r: DD): [DD, DD] {
  const r2 = ddMul(r, r);
  // sin r = r * sum (-1)^k r^2k / (2k+1)!, cos r = sum (-1)^k r^2k / (2k)!, k = 0..15 (Horner).
  const signed = (c: DD, k: number): DD => (k % 2 === 0 ? c : ddNeg(c));
  let sinPoly = signed(INV_FACT[31]!, 15);
  let cosPoly = signed(INV_FACT[30]!, 15);
  for (let k = 14; k >= 0; k--) {
    sinPoly = ddAdd(signed(INV_FACT[2 * k + 1]!, k), ddMul(r2, sinPoly));
    cosPoly = ddAdd(signed(INV_FACT[2 * k]!, k), ddMul(r2, cosPoly));
  }
  return [ddMul(r, sinPoly), cosPoly];
}

/** [sin x, cos x] in double-double, or undefined outside the reduced range. */
function sinCosDD(x: number): [DD, DD] | undefined {
  if (!Number.isFinite(x) || Math.abs(x) > 1e5) return undefined;
  const k = Math.round(x / PIO2_1);
  let r = ddAdd([x, 0], ddNeg(twoProd(k, PIO2_1)));
  r = ddAdd(r, ddNeg(twoProd(k, PIO2_2)));
  r = ddAdd(r, [-(k * PIO2_3), 0]);
  const [s, c] = sinCosReduced(r);
  switch (((k % 4) + 4) % 4) {
    case 0:
      return [s, c];
    case 1:
      return [c, ddNeg(s)];
    case 2:
      return [ddNeg(s), ddNeg(c)];
    default:
      return [ddNeg(c), s];
  }
}

function crSin(x: number): number {
  if (x === 0) return x;
  const sc = sinCosDD(x);
  return sc ? ddRound(sc[0]) : Math.sin(x);
}

function crCos(x: number): number {
  const sc = sinCosDD(x);
  return sc ? ddRound(sc[1]) : Math.cos(x);
}

function crTan(x: number): number {
  if (x === 0) return x;
  const sc = sinCosDD(x);
  return sc ? ddRound(ddDiv(sc[0], sc[1])) : Math.tan(x);
}

/** sqrt of a double in double-double. */
function ddSqrt(a: number): DD {
  const s0 = Math.sqrt(a);
  if (s0 === 0) return [s0, 0];
  const diff = ddAdd([a, 0], ddNeg(twoProd(s0, s0)));
  return quickTwoSum(s0, diff[0] / (2 * s0));
}

/** asin of a small double-double (one Newton step from Math.asin). */
function ddAsin(s: DD): DD {
  const y0 = Math.asin(s[0]);
  const [sn, cs] = sinCosDD(y0)!;
  return ddAdd([y0, 0], ddDiv(ddAdd(s, ddNeg(sn)), cs));
}

function crAcos(x: number): number {
  if (!(x >= -1 && x <= 1)) return Math.acos(x);
  if (x === 1) return 0;
  if (x === -1) return PI_DD[0];
  if (x > 0.5) return ddRound(ddMulD(ddAsin(ddSqrt((1 - x) / 2)), 2));
  if (x < -0.5) return ddRound(ddAdd(PI_DD, ddNeg(ddMulD(ddAsin(ddSqrt((1 + x) / 2)), 2))));
  const y0 = Math.acos(x);
  const [s, c] = sinCosDD(y0)!;
  return ddRound(ddAdd([y0, 0], ddDiv(ddAdd(c, [-x, 0]), s)));
}

function crAtan2(y: number, x: number): number {
  if (y === 0 || x === 0 || !Number.isFinite(y) || !Number.isFinite(x)) return Math.atan2(y, x);
  const t0 = Math.atan2(y, x);
  const [s, c] = sinCosDD(t0)!;
  const num = ddAdd(ddMulD(c, y), ddNeg(ddMulD(s, x)));
  const den = ddAdd(ddMulD(c, x), ddMulD(s, y));
  return ddRound(ddAdd([t0, 0], ddDiv(num, den)));
}

// ---------------------------------------------------------------------------------------------
// CPython complex arithmetic (3.11 and 3.13 promote a float operand to complex(x, 0.0)).

type C = readonly [number, number];
const I: C = [0, 1];
const ZERO: C = [0, 0];
/** A Python float or int promoted to complex. */
const R = (x: number): C => [x, 0];
const cadd = (a: C, b: C): C => [a[0] + b[0], a[1] + b[1]];
const csub = (a: C, b: C): C => [a[0] - b[0], a[1] - b[1]];
const cmul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const cneg = (a: C): C => [-a[0], -a[1]];
const conj = (a: C): C => [a[0], -a[1]];
const cabs = (a: C): number => Math.hypot(a[0], a[1]);

/** CPython `_Py_c_quot`. */
function cdiv(a: C, b: C): C {
  const absBr = Math.abs(b[0]);
  const absBi = Math.abs(b[1]);
  if (absBr >= absBi) {
    if (absBr === 0) throw new Error('complex division by zero');
    const ratio = b[1] / b[0];
    const denom = b[0] + b[1] * ratio;
    return [(a[0] + a[1] * ratio) / denom, (a[1] - a[0] * ratio) / denom];
  }
  if (absBi >= absBr) {
    const ratio = b[0] / b[1];
    const denom = b[0] * ratio + b[1];
    return [(a[0] * ratio + a[1]) / denom, (a[1] * ratio - a[0]) / denom];
  }
  return [NaN, NaN];
}

/** Python `x + y * 1j` for floats x, y. */
const mkc = (x: number, y: number): C => cadd(R(x), cmul(R(y), I));

/** Python `math.sqrt`, which raises on a negative argument. */
function pySqrt(x: number): number {
  if (x < 0) throw new Error('math domain error');
  return Math.sqrt(x);
}

/** `cmath.isclose(a, b, rel_tol=1e-9, abs_tol=atol)`. */
function cIsClose(a: C, b: C, atol: number, rtol = 1e-9): boolean {
  if (a[0] === b[0] && a[1] === b[1]) return true;
  const diff = cabs(csub(a, b));
  return diff <= rtol * cabs(b) || diff <= rtol * cabs(a) || diff <= atol;
}

/** Python `min(a, b)` / `max(a, b)`: the first wins ties. */
const pyMin = (a: number, b: number): number => (b < a ? b : a);
const pyMax = (a: number, b: number): number => (b > a ? b : a);

// ---------------------------------------------------------------------------------------------
// Numbers (inkex/utils.py NUMBER_REX, the SVG path data BNF)

const NUMBER_REX =
  /[+-]?(?:(?:[0-9]*\.[0-9]+|[0-9]+\.)(?:[eE][+-]?[0-9]+)?|[0-9]+[eE][+-]?[0-9]+)|[+-]?[0-9]+/g;

/** inkex `strargs`: every number in the string, anything else skipped. */
function strargs(s: string): number[] {
  return Array.from(s.matchAll(NUMBER_REX), (m) => Number(m[0]));
}

// ---------------------------------------------------------------------------------------------
// Transforms (inkex/transforms.py Transform)

interface Tf {
  a1: C;
  a2: C;
  a3: C;
}

const TF_IDENTITY: Tf = { a1: [1, 0], a2: [0, 0], a3: [0, 0] };
const TF_TOLERANCE = 1e-5; // Transform.absolute_tolerance

/** `Transform.__fastmatmul`, with the conjugates passed when Python conjugates a float. */
function fastmatmul(
  t: Tf,
  o1: C,
  o2: C,
  o3: C,
  c1: C = conj(o1),
  c2: C = conj(o2),
  c3: C = conj(o3),
): Tf {
  return {
    a1: cadd(cmul(t.a1, o1), cmul(t.a2, c2)),
    a2: cadd(cmul(t.a1, o2), cmul(t.a2, c1)),
    a3: cadd(cadd(cmul(t.a1, o3), cmul(t.a2, c3)), t.a3),
  };
}

function tfFromHexad(h: readonly number[]): Tf {
  const [a, b, c, d, e, f] = h as InkMatrix;
  // arg1 = (a + d) / 2 + 1j * (b - c) / 2
  const a1 = cadd(R((a + d) / 2), cdiv(cmul(I, R(b - c)), R(2)));
  const a2 = cadd(R((a - d) / 2), cdiv(cmul(I, R(b + c)), R(2)));
  const a3 = mkc(e, f);
  return { a1, a2, a3 };
}

function tfToHexad(t: Tf): InkMatrix {
  const sum = cadd(t.a1, t.a2);
  return [sum[0], sum[1], csub(t.a2, t.a1)[1], csub(t.a1, t.a2)[0], t.a3[0], t.a3[1]];
}

/** The complex triple behind each matrix this module returned. */
const exactTf = new WeakMap<readonly number[], Tf>();

function toInkMatrix(t: Tf): InkMatrix {
  const m = tfToHexad(t);
  exactTf.set(m, t);
  return m;
}

function toTf(m: readonly number[]): Tf {
  const t = exactTf.get(m);
  if (t) {
    const h = tfToHexad(t);
    if (h.every((v, i) => Object.is(v, m[i]))) return t;
  }
  return tfFromHexad(m);
}

function addTranslate(t: Tf, args: number[]): Tf {
  if (args.length > 2) throw new Error('translate: too many arguments');
  const tr: C = [args[0] ?? 0, args[1] ?? 0]; // complex(*args)
  return fastmatmul(t, R(1), R(0), tr, R(1), R(0));
}

function addScale(t: Tf, args: number[]): Tf {
  if (args.length < 1 || args.length > 2) throw new Error('scale takes one or two arguments');
  const scX = args[0]!;
  const scY = args[1] ?? scX;
  const p = (scX + scY) / 2;
  const q = (scX - scY) / 2;
  return fastmatmul(t, R(p), R(q), R(0), R(p), R(q), R(0));
}

function addRotate(t: Tf, deg: number, center: number[]): Tf {
  if (center.length > 2) throw new Error('rotate: too many arguments');
  const c: C = [center[0] ?? 0, center[1] ?? 0]; // complex(Vector2d(*args))
  const rad = deg * (Math.PI / 180);
  const cs = cadd(R(crCos(rad)), cmul(I, R(crSin(rad))));
  let r = fastmatmul(t, cs, R(0), c, conj(cs), R(0));
  r = fastmatmul(r, [1, 0], [0, 0], cneg(c));
  return r;
}

function addSkew(t: Tf, deg: number, y: boolean): Tf {
  const ttan = crTan(deg * (Math.PI / 180)) / 2;
  const tj = cmul(R(ttan), I);
  const o1 = y ? cadd(R(1), tj) : csub(R(1), tj);
  const o2 = cadd(R(0), tj);
  return fastmatmul(t, o1, o2, [0, 0]);
}

function addMatrix(t: Tf, args: number[]): Tf {
  if (args.length !== 6) throw new Error('matrix takes six arguments');
  const o = tfFromHexad(args);
  return fastmatmul(t, o.a1, o.a2, o.a3);
}

const TRM = /(translate|scale|rotate|skewX|skewY|matrix)\s*\(([^)]*)\)\s*,?/g;

function parseTf(s: string): Tf {
  let t = TF_IDENTITY;
  for (const m of s.trim().matchAll(TRM)) {
    const fn = m[1]!;
    const v = strargs(m[2]!);
    if (fn === 'translate') t = addTranslate(t, v);
    else if (fn === 'scale') t = addScale(t, v);
    else if (fn === 'rotate') {
      if (v.length < 1) throw new Error('rotate needs an angle');
      t = addRotate(t, v[0]!, v.slice(1));
    } else if (fn === 'matrix') t = addMatrix(t, v);
    else {
      if (v.length !== 1) throw new Error(`${fn} takes one argument`);
      t = addSkew(t, v[0]!, fn === 'skewY');
    }
  }
  return t;
}

/** `Transform.__neg__`. */
function invertTf(t: Tf): Tf {
  const det = csub(cmul(t.a1, conj(t.a1)), cmul(t.a2, conj(t.a2)));
  const na1 = cdiv(conj(t.a1), det);
  const na2 = cneg(cdiv(t.a2, det));
  const na3 = csub(cmul(cneg(na1), t.a3), cmul(na2, conj(t.a3)));
  return { a1: na1, a2: na2, a3: na3 };
}

/** `Transform.capply_to_point`. */
function capply(t: Tf, p: C): C {
  return cadd(cadd(cmul(t.a1, p), cmul(t.a2, conj(p))), t.a3);
}

/** inkex `Transform(s)`. The empty string is the identity. */
export function parseInkTransform(s: string): InkMatrix {
  return toInkMatrix(parseTf(s));
}

/** inkex `a @ b`: apply `b`, then `a`. */
export function composeInk(a: InkMatrix, b: InkMatrix): InkMatrix {
  const o = toTf(b);
  return toInkMatrix(fastmatmul(toTf(a), o.a1, o.a2, o.a3));
}

/** inkex `-t`. */
export function invertInk(m: InkMatrix): InkMatrix {
  return toInkMatrix(invertTf(toTf(m)));
}

/**
 * inkex `str(Transform)`: '', translate, scale, rotate or matrix, numbers in '.6g'. The numbers
 * are inkex's `to_hexad()`, read back from the complex triple (`a = (arg1 + arg2).real`), not the
 * hexad given: a plain hexad goes in as inkex's `Transform(hexad)` would take it, so `scale(1e-12,
 * 1)` prints `scale(1.00003e-12, 1)`, as inkex does (#45).
 */
export function formatInkTransform(m: InkMatrix): string {
  const hexad = tfToHexad(toTf(m));
  const [a, b, c, d, e, f] = hexad;
  const tol = TF_TOLERANCE;
  const isTranslate =
    Math.abs(a - 1) <= tol && Math.abs(d - 1) <= tol && Math.abs(b) <= tol && Math.abs(c) <= tol;
  if (isTranslate) {
    const t = toTf(m);
    const identity =
      cIsClose(TF_IDENTITY.a1, t.a1, tol) &&
      cIsClose(TF_IDENTITY.a2, t.a2, tol) &&
      cIsClose(TF_IDENTITY.a3, t.a3, tol);
    if (identity) return '';
    return `translate(${pyFormatG6(e)}, ${pyFormatG6(f)})`;
  }
  const isScale =
    Math.abs(e) <= tol && Math.abs(f) <= tol && Math.abs(b) <= tol && Math.abs(c) <= tol;
  if (isScale) return `scale(${pyFormatG6(a)}, ${pyFormatG6(d)})`;
  const isURT = Math.abs(a - d) <= tol && Math.abs(b + c) <= tol;
  const isRotate =
    isURT && Math.abs(e) <= tol && Math.abs(f) <= tol && Math.abs(a * a + b * b - 1) <= tol;
  if (isRotate) return `rotate(${pyFormatG6((crAtan2(b, a) * 180) / Math.PI)})`;
  return `matrix(${hexad.map(pyFormatG6).join(' ')})`;
}

/**
 * Ink/Stitch `get_correction_transform` as the glyph loader uses it (GL:73):
 * `-Transform(str(-t))`, so the inverse goes through a '.6g' string and back.
 */
export function correctionTransform(t: InkMatrix): InkMatrix {
  return invertInk(parseInkTransform(formatInkTransform(invertInk(t))));
}

// ---------------------------------------------------------------------------------------------
// Path commands (inkex/paths/lines.py, curves.py, quadratic.py, arc.py)

type Cmd =
  | { letter: 'M' | 'm' | 'L' | 'l' | 'T' | 't'; arg1: C }
  | { letter: 'Z' | 'z' }
  | { letter: 'H' | 'h' | 'V' | 'v'; v: number }
  | { letter: 'C' | 'c'; arg1: C; arg2: C; arg3: C }
  | { letter: 'S' | 's' | 'Q' | 'q'; arg1: C; arg2: C }
  | {
      letter: 'A' | 'a';
      radius: C;
      rot: number;
      largeArc: number;
      sweep: number;
      endpoint: C;
    };

type ArcCmd = Extract<Cmd, { letter: 'A' | 'a' }>;
type CubicCmd = { letter: 'C'; arg1: C; arg2: C; arg3: C };

const NARGS: Record<string, number> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

/** The implicit next command (`next_command`). */
function nextLetter(letter: string): string {
  if (letter === 'M') return 'L';
  if (letter === 'm') return 'l';
  if (letter === 'Z' || letter === 'z') return 'M';
  return letter;
}

function makeCmd(letter: string, a: number[]): Cmd {
  switch (letter) {
    case 'M':
    case 'm':
    case 'L':
    case 'l':
    case 'T':
    case 't':
      return { letter, arg1: mkc(a[0]!, a[1]!) };
    case 'Z':
    case 'z':
      return { letter };
    case 'H':
    case 'h':
    case 'V':
    case 'v':
      return { letter, v: a[0]! };
    case 'C':
    case 'c':
      return {
        letter,
        arg1: mkc(a[0]!, a[1]!),
        arg2: mkc(a[2]!, a[3]!),
        arg3: mkc(a[4]!, a[5]!),
      };
    case 'S':
    case 's':
    case 'Q':
    case 'q':
      return { letter, arg1: mkc(a[0]!, a[1]!), arg2: mkc(a[2]!, a[3]!) };
    case 'A':
    case 'a':
      return {
        letter,
        radius: mkc(a[0]!, a[1]!),
        rot: a[2]!,
        largeArc: a[3]!,
        sweep: a[4]!,
        endpoint: mkc(a[5]!, a[6]!),
      };
    default:
      throw new Error(`unknown path command ${letter}`);
  }
}

const isRelative = (c: Cmd): boolean => c.letter === c.letter.toLowerCase();

function cmdArgs(c: Cmd): number[] {
  switch (c.letter) {
    case 'M':
    case 'm':
    case 'L':
    case 'l':
    case 'T':
    case 't':
      return [c.arg1[0], c.arg1[1]];
    case 'Z':
    case 'z':
      return [];
    case 'H':
    case 'h':
    case 'V':
    case 'v':
      return [c.v];
    case 'C':
    case 'c':
      return [c.arg1[0], c.arg1[1], c.arg2[0], c.arg2[1], c.arg3[0], c.arg3[1]];
    case 'S':
    case 's':
    case 'Q':
    case 'q':
      return [c.arg1[0], c.arg1[1], c.arg2[0], c.arg2[1]];
    case 'A':
    case 'a':
      return [c.radius[0], c.radius[1], c.rot, c.largeArc, c.sweep, c.endpoint[0], c.endpoint[1]];
  }
}

/** `PathCommand.__str__`. */
function cmdToString(c: Cmd): string {
  return `${c.letter} ${cmdArgs(c).map(pyFormatG6).join(' ')}`.trim();
}

function cendPoint(c: Cmd, first: C, prev: C): C {
  switch (c.letter) {
    case 'M':
    case 'L':
    case 'T':
      return c.arg1;
    case 'm':
    case 'l':
    case 't':
      return cadd(c.arg1, prev);
    case 'Z':
    case 'z':
      return first;
    case 'H':
      return cadd(R(c.v), cmul(R(prev[1]), I));
    case 'h':
      return cadd(R(c.v + prev[0]), cmul(R(prev[1]), I));
    case 'V':
      return cadd(R(prev[0]), cmul(R(c.v), I));
    case 'v':
      return cadd(R(prev[0]), cmul(R(prev[1] + c.v), I));
    case 'C':
      return c.arg3;
    case 'c':
      return cadd(c.arg3, prev);
    case 'S':
    case 'Q':
      return c.arg2;
    case 's':
    case 'q':
      return cadd(c.arg2, prev);
    case 'A':
      return c.endpoint;
    case 'a':
      return cadd(c.endpoint, prev);
  }
}

/** `2 * prev - prev_prev`, the reflected control point of S and T. */
const reflect = (prev: C, prevPrev: C): C => csub(cmul(R(2), prev), prevPrev);

function ccontrolPoints(c: Cmd, first: C, prev: C, prevPrev: C): C[] {
  switch (c.letter) {
    case 'M':
      return [c.arg1];
    case 'm':
      return [cadd(c.arg1, prev)];
    case 'L':
    case 'l':
    case 'Z':
    case 'z':
    case 'H':
    case 'h':
    case 'V':
    case 'v':
      return [cendPoint(c, first, prev)];
    case 'C':
      return [c.arg1, c.arg2, c.arg3];
    case 'c':
      return [cadd(c.arg1, prev), cadd(c.arg2, prev), cadd(c.arg3, prev)];
    case 'S':
      return [reflect(prev, prevPrev), c.arg1, c.arg2];
    case 's':
      return [reflect(prev, prevPrev), cadd(c.arg1, prev), cadd(c.arg2, prev)];
    case 'Q':
      return [c.arg1, c.arg2];
    case 'q':
      return [cadd(c.arg1, prev), cadd(c.arg2, prev)];
    case 'T':
      return [reflect(prev, prevPrev), c.arg1];
    case 't':
      return [reflect(prev, prevPrev), cadd(c.arg1, prev)];
    case 'A':
      return [c.endpoint];
    case 'a':
      return [cadd(c.endpoint, prev)];
  }
}

const THIRD = 1.0 / 3;
const TWO_THIRDS = 2.0 / 3;

/** Quadratic to cubic: (1/3 p0 + 2/3 q, 2/3 q + 1/3 p2, p2). */
function elevate(prev: C, q: C, end: C): C[] {
  return [
    cadd(cmul(R(THIRD), prev), cmul(R(TWO_THIRDS), q)),
    cadd(cmul(R(TWO_THIRDS), q), cmul(R(THIRD), end)),
    end,
  ];
}

/** `ccurve_points`: the command as one cubic (not for arcs). */
function ccurvePoints(c: Cmd, first: C, prev: C, prevPrev: C): C[] {
  switch (c.letter) {
    case 'M':
      return [prev, c.arg1, c.arg1];
    case 'm': {
      const p = cadd(c.arg1, prev);
      return [prev, p, p];
    }
    case 'L':
    case 'l':
    case 'Z':
    case 'z':
    case 'H':
    case 'h':
    case 'V':
    case 'v': {
      const p = cendPoint(c, first, prev);
      return [prev, p, p];
    }
    case 'C':
    case 'c':
    case 'S':
    case 's':
      return ccontrolPoints(c, first, prev, prevPrev);
    case 'Q':
      return elevate(prev, c.arg1, c.arg2);
    case 'q': {
      // pt1 = 1/3 prev + 2/3 (prev + arg1); pt2 = 2/3 (prev + arg1) + 1/3 (prev + arg2)
      const q = cadd(prev, c.arg1);
      return [
        cadd(cmul(R(THIRD), prev), cmul(R(TWO_THIRDS), q)),
        cadd(cmul(R(TWO_THIRDS), q), cmul(R(THIRD), cadd(prev, c.arg2))),
        cadd(prev, c.arg2),
      ];
    }
    case 'T':
      return elevate(prev, reflect(prev, prevPrev), c.arg1);
    case 't':
      return elevate(prev, reflect(prev, prevPrev), cadd(c.arg1, prev));
    case 'A':
    case 'a':
      throw new Error('arcs have no single cubic');
  }
}

function toAbsoluteCmd(c: Cmd, prev: C): Cmd {
  switch (c.letter) {
    case 'm':
      return { letter: 'M', arg1: cadd(prev, c.arg1) };
    case 'l':
      return { letter: 'L', arg1: cadd(prev, c.arg1) };
    case 't':
      return { letter: 'T', arg1: cadd(c.arg1, prev) };
    case 'z':
      return { letter: 'Z' };
    case 'h':
      return { letter: 'H', v: prev[0] + c.v };
    case 'v':
      return { letter: 'V', v: prev[1] + c.v };
    case 'c':
      return {
        letter: 'C',
        arg1: cadd(c.arg1, prev),
        arg2: cadd(c.arg2, prev),
        arg3: cadd(c.arg3, prev),
      };
    case 's':
      return { letter: 'S', arg1: cadd(c.arg1, prev), arg2: cadd(c.arg2, prev) };
    case 'q':
      return { letter: 'Q', arg1: cadd(c.arg1, prev), arg2: cadd(c.arg2, prev) };
    case 'a':
      return { ...c, letter: 'A', endpoint: cadd(c.endpoint, prev) };
    default:
      return makeCmd(c.letter, cmdArgs(c)); // `self.__class__(*self.args)`
  }
}

function toRelativeCmd(c: Cmd, prev: C): Cmd {
  switch (c.letter) {
    case 'M':
      return { letter: 'm', arg1: csub(c.arg1, prev) };
    case 'L':
      return { letter: 'l', arg1: csub(c.arg1, prev) };
    case 'T':
      return { letter: 't', arg1: csub(c.arg1, prev) };
    case 'Z':
      return { letter: 'z' };
    case 'H':
      return { letter: 'h', v: c.v - prev[0] };
    case 'V':
      return { letter: 'v', v: c.v - prev[1] };
    case 'C':
      return {
        letter: 'c',
        arg1: csub(c.arg1, prev),
        arg2: csub(c.arg2, prev),
        arg3: csub(c.arg3, prev),
      };
    case 'S':
      return { letter: 's', arg1: csub(c.arg1, prev), arg2: csub(c.arg2, prev) };
    case 'Q':
      return { letter: 'q', arg1: csub(c.arg1, prev), arg2: csub(c.arg2, prev) };
    case 'A':
      return { ...c, letter: 'a', endpoint: csub(c.endpoint, prev) };
    default:
      return makeCmd(c.letter, cmdArgs(c)); // `self.__class__(*self.args)`
  }
}

/** `Arc.transform`. */
function transformArc(c: ArcCmd, t: Tf): Cmd {
  const newend = capply(t, c.endpoint);
  let tt = t;
  if (c.rot !== 0) {
    const r = addRotate(TF_IDENTITY, c.rot, []);
    tt = fastmatmul(t, r.a1, r.a2, r.a3);
  }
  // upstream quirk: the hexad (a, b, c, d) is unpacked as a, c, b, d.
  const [a, cc, b, d] = tfToHexad(tt);
  const detT = a * d - b * cc;
  const detT2 = detT * detT;
  const rx = c.radius[0];
  const ry = c.radius[1];
  const degen = (): Cmd => ({ ...c, letter: 'A', endpoint: newend });
  if (rx === 0 || ry === 0 || detT2 === 0) return degen();
  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const A = ((d * d) / rx2 + (cc * cc) / ry2) / detT2;
  const B = -((d * b) / rx2 + (cc * a) / ry2) / detT2;
  const D = ((b * b) / rx2 + (a * a) / ry2) / detT2;
  const theta = crAtan2(-2 * B, D - A) / 2;
  const thetaDeg = (theta * 180.0) / Math.PI;
  const DA = D - A;
  const l2 = 4 * (B * B) + DA * DA;
  const delta = l2 === 0 ? 0.0 : (0.5 * (-(DA * DA) - 4 * (B * B))) / pySqrt(l2);
  const half = (A + D) / 2;
  // Python raises ValueError for a negative root and ZeroDivisionError (-> degen) for a zero.
  const sx = pySqrt(half + delta);
  if (sx === 0) return degen();
  const rxN = 1.0 / sx;
  const sy = pySqrt(half - delta);
  if (sy === 0) return degen();
  const ryN = 1.0 / sy;
  const sweep = detT > 0 ? c.sweep : c.sweep > 0 ? 0 : 1;
  return {
    letter: 'A',
    radius: cadd(R(rxN), cmul(I, R(ryN))),
    rot: thetaDeg,
    largeArc: c.largeArc,
    sweep,
    endpoint: newend,
  };
}

/** `AbsolutePathCommand.transform` (H and V are turned into lines before this). */
function transformAbs(c: Cmd, t: Tf): Cmd {
  switch (c.letter) {
    case 'M':
    case 'L':
    case 'T':
      return { letter: c.letter, arg1: capply(t, c.arg1) };
    case 'Z':
      return c;
    case 'C':
      return {
        letter: 'C',
        arg1: capply(t, c.arg1),
        arg2: capply(t, c.arg2),
        arg3: capply(t, c.arg3),
      };
    case 'S':
    case 'Q':
      return { letter: c.letter, arg1: capply(t, c.arg1), arg2: capply(t, c.arg2) };
    case 'A':
      return transformArc(c, t);
    default:
      throw new Error(`${c.letter} can't be transformed directly`);
  }
}

// ---------------------------------------------------------------------------------------------
// Arcs to cubics (inkex/paths/arc.py arc_to_path)

type Mat2 = [[number, number], [number, number]];

function matprod(mlist: Mat2[]): Mat2 {
  let prod = mlist[0]!;
  for (const mat of mlist.slice(1)) {
    const a00 = prod[0][0] * mat[0][0] + prod[0][1] * mat[1][0];
    const a01 = prod[0][0] * mat[0][1] + prod[0][1] * mat[1][1];
    const a10 = prod[1][0] * mat[0][0] + prod[1][1] * mat[1][0];
    const a11 = prod[1][0] * mat[0][1] + prod[1][1] * mat[1][1];
    prod = [
      [a00, a01],
      [a10, a11],
    ];
  }
  return prod;
}

const rotmat = (teta: number): Mat2 => [
  [crCos(teta), -crSin(teta)],
  [crSin(teta), crCos(teta)],
];

function applymat(mat: Mat2, point: number[]): void {
  const x = mat[0][0] * point[0]! + mat[0][1] * point[1]!;
  const y = mat[1][0] * point[0]! + mat[1][1] * point[1]!;
  point[0] = x;
  point[1] = y;
}

const norm = (p: number[]): number => Math.sqrt(p[0]! * p[0]! + p[1]! * p[1]!);

/** `arc_to_path`: [handleIn, node, handleOut] triplets from `point` along the arc. */
function arcToPath(point: Pt2, params: number[]): Pt2[][] {
  const A: number[] = [point[0], point[1]];
  const [rx, ry, tetaDeg, longflag, sweepflag, x2, y2] = params as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const teta = (tetaDeg * Math.PI) / 180.0;
  const B: number[] = [x2, y2];
  if (rx === 0 || ry === 0 || (A[0] === B[0] && A[1] === B[1])) {
    return [
      [
        [A[0]!, A[1]!],
        [A[0]!, A[1]!],
        [A[0]!, A[1]!],
      ],
      [
        [B[0]!, B[1]!],
        [B[0]!, B[1]!],
        [B[0]!, B[1]!],
      ],
    ];
  }
  let mat = matprod([
    rotmat(teta),
    [
      [1.0 / rx, 0.0],
      [0.0, 1.0 / ry],
    ],
    rotmat(-teta),
  ]);
  applymat(mat, A);
  applymat(mat, B);
  const k = [-(B[1]! - A[1]!), B[0]! - A[0]!];
  let d = k[0]! * k[0]! + k[1]! * k[1]!;
  k[0] = k[0]! / Math.sqrt(d);
  k[1] = k[1]! / Math.sqrt(d);
  d = Math.sqrt(pyMax(0, 1 - d / 4.0));
  if (longflag === sweepflag) d *= -1;
  const O = [(B[0]! + A[0]!) / 2.0 + d * k[0]!, (B[1]! + A[1]!) / 2.0 + d * k[1]!];
  const OA = [A[0]! - O[0]!, A[1]! - O[1]!];
  const OB = [B[0]! - O[0]!, B[1]! - O[1]!];
  let start = crAcos(OA[0]! / norm(OA));
  if (OA[1]! < 0) start *= -1;
  let end = crAcos(OB[0]! / norm(OB));
  if (OB[1]! < 0) end *= -1;
  if (sweepflag && start > end) end += 2 * Math.PI;
  if (!sweepflag && start < end) end -= 2 * Math.PI;
  const nbSectors = Math.trunc((Math.abs(start - end) * 2) / Math.PI) + 1;
  const dTeta = (end - start) / nbSectors;
  const v = (4 * crTan(dTeta / 4.0)) / 3.0;
  const p: number[][][] = [];
  for (let i = 0; i < nbSectors + 1; i++) {
    const angle = start + i * dTeta;
    const cos = crCos(angle);
    const sin = crSin(angle);
    const v1 = [O[0]! + cos - -v * sin, O[1]! + sin + -v * cos];
    const pt = [O[0]! + cos, O[1]! + sin];
    const v2 = [O[0]! + cos - v * sin, O[1]! + sin + v * cos];
    p.push([v1, pt, v2]);
  }
  p[0]![0] = [...p[0]![1]!];
  p[p.length - 1]![2] = [...p[p.length - 1]![1]!];
  mat = matprod([
    rotmat(teta),
    [
      [rx, 0],
      [0, ry],
    ],
    rotmat(-teta),
  ]);
  for (const pts of p) {
    applymat(mat, pts[0]!);
    applymat(mat, pts[1]!);
    applymat(mat, pts[2]!);
  }
  return p as Pt2[][];
}

/** `Arc.to_curves`: the arc from `prev` as cubic commands. */
function arcToCurves(c: ArcCmd, prev: C): CubicCmd[] {
  const abs = c.letter === 'a' ? (toAbsoluteCmd(c, prev) as ArcCmd) : c;
  const p = arcToPath([prev[0], prev[1]], cmdArgs(abs));
  const curves: CubicCmd[] = [];
  for (let i = 1; i < p.length; i++) {
    const previous = p[i - 1]!;
    const segment = p[i]!;
    curves.push({
      letter: 'C',
      arg1: [previous[2]![0], previous[2]![1]],
      arg2: [segment[0]![0], segment[0]![1]],
      arg3: [segment[1]![0], segment[1]![1]],
    });
  }
  return curves;
}

// ---------------------------------------------------------------------------------------------
// Bounding boxes (inkex/transforms.py BoundingInterval, cubic_extrema, quadratic_extrema)

class Interval {
  minimum: number;
  maximum: number;
  constructor(minimum: number, maximum: number) {
    this.minimum = minimum;
    this.maximum = maximum;
  }
  static of(a: number, b: number = a): Interval {
    return new Interval(pyMin(a, b), pyMax(a, b));
  }
  add(o: Interval): void {
    this.minimum = pyMin(this.minimum, o.minimum);
    this.maximum = pyMax(this.maximum, o.maximum);
  }
  has(v: number): boolean {
    return this.minimum <= v && v <= this.maximum;
  }
}

function cubicExtrema(py0: number, py1: number, py2: number, py3: number): Interval {
  const atol = 1e-9;
  let cmin = pyMin(py0, py3);
  let cmax = pyMax(py0, py3);
  const pd1 = py1 - py0;
  const pd2 = py2 - py1;
  const pd3 = py3 - py2;
  const isBigger = (point: number): void => {
    if (0 < point && point < 1) {
      const pyx =
        py0 * (1 - point) * (1 - point) * (1 - point) +
        3 * py1 * point * (1 - point) * (1 - point) +
        3 * py2 * point * point * (1 - point) +
        py3 * point * point * point;
      cmin = pyMin(cmin, pyx);
      cmax = pyMax(cmax, pyx);
    }
  };
  if (Math.abs(pd1 - 2 * pd2 + pd3) > atol) {
    if (pd2 * pd2 > pd1 * pd3) {
      const pds = Math.sqrt(pd2 * pd2 - pd1 * pd3);
      isBigger((pd1 - pd2 + pds) / (pd1 - 2 * pd2 + pd3));
      isBigger((pd1 - pd2 - pds) / (pd1 - 2 * pd2 + pd3));
    }
  } else if (Math.abs(pd2 - pd1) > atol) {
    isBigger(-pd1 / (2 * (pd2 - pd1)));
  }
  return Interval.of(cmin, cmax);
}

function quadraticExtrema(py0: number, py1: number, py2: number): Interval {
  const atol = 1e-9;
  let cmin = pyMin(py0, py2);
  let cmax = pyMax(py0, py2);
  if (Math.abs(py0 + py2 - 2 * py1) > atol) {
    const point = (py0 - py1) / (py0 + py2 - 2 * py1);
    if (0 < point && point < 1) {
      const pyx =
        py0 * (1 - point) * (1 - point) + 2 * py1 * point * (1 - point) + py2 * point * point;
      cmin = pyMin(cmin, pyx);
      cmax = pyMax(cmax, pyx);
    }
  }
  return Interval.of(cmin, cmax);
}

interface BBox {
  x: Interval;
  y: Interval;
}

/** `update_bounding_box` with `last` = [prev2_control, previous_end]. */
function updateBoundingBox(c: Cmd, first: C, prevPrev: C, prev: C, bbox: BBox): void {
  if (isRelative(c)) {
    updateBoundingBox(toAbsoluteCmd(c, prev), first, prevPrev, prev, bbox);
    return;
  }
  switch (c.letter) {
    case 'M':
      bbox.x.add(Interval.of(c.arg1[0]));
      bbox.y.add(Interval.of(c.arg1[1]));
      return;
    case 'L':
      bbox.x.add(Interval.of(prev[0], c.arg1[0]));
      bbox.y.add(Interval.of(prev[1], c.arg1[1]));
      return;
    case 'Z':
      return;
    case 'H':
      bbox.x.add(Interval.of(prev[0], c.v));
      bbox.y.add(Interval.of(prev[1]));
      return;
    case 'V':
      bbox.x.add(Interval.of(prev[0]));
      bbox.y.add(Interval.of(prev[1], c.v));
      return;
    case 'C': {
      const xs = [prev[0], c.arg1[0], c.arg2[0], c.arg3[0]] as const;
      const ys = [prev[1], c.arg1[1], c.arg2[1], c.arg3[1]] as const;
      if (!xs.every((v) => bbox.x.has(v))) bbox.x.add(cubicExtrema(...xs));
      if (!ys.every((v) => bbox.y.has(v))) bbox.y.add(cubicExtrema(...ys));
      return;
    }
    case 'S': {
      const [a1, a2, a3] = ccurvePoints(c, ZERO, prev, prevPrev) as [C, C, C];
      updateBoundingBox({ letter: 'C', arg1: a1, arg2: a2, arg3: a3 }, first, prevPrev, prev, bbox);
      return;
    }
    case 'Q': {
      const xs = [prev[0], c.arg1[0], c.arg2[0]] as const;
      const ys = [prev[1], c.arg1[1], c.arg2[1]] as const;
      if (!xs.every((v) => bbox.x.has(v))) bbox.x.add(quadraticExtrema(...xs));
      if (!ys.every((v) => bbox.y.has(v))) bbox.y.add(quadraticExtrema(...ys));
      return;
    }
    case 'T': {
      const [q1, q2] = ccontrolPoints(c, prev, prev, prevPrev) as [C, C];
      updateBoundingBox({ letter: 'Q', arg1: q1, arg2: q2 }, first, prevPrev, prev, bbox);
      return;
    }
    case 'A': {
      let p = prev;
      for (const seg of arcToCurves(c, prev)) {
        updateBoundingBox(seg, first, ZERO, p, bbox);
        p = cendPoint(seg, first, p);
      }
      return;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Path and CubicSuperPath (inkex/paths/path.py)

const LEX_REX = /([MLHVCSQTAZmlhvcsqtaz])([^MLHVCSQTAZmlhvcsqtaz]*)/g;

/** `Path.parse_string`. A command short of numbers ends the parse, dropping the rest. */
function parseString(d: string): Cmd[] {
  const out: Cmd[] = [];
  for (const m of d.matchAll(LEX_REX)) {
    const args = strargs(m[2]!);
    let letter = m[1]!;
    let i = 0;
    while (i < args.length || NARGS[letter.toUpperCase()] === 0) {
      const n = NARGS[letter.toUpperCase()]!;
      if (args.length - i < n) return out;
      const seg = makeCmd(letter, args.slice(i, i + n));
      i += n;
      letter = nextLetter(letter);
      out.push(seg);
    }
  }
  return out;
}

/** A pt pair from a complex (`Vector2d.c2t`). */
const c2t = (c: C): Pt2 => [c[0], c[1]];

/** inkex `Path`: path commands as written, relative or absolute. */
export class InkPath {
  private readonly cmds: readonly Cmd[];

  private constructor(cmds: readonly Cmd[]) {
    this.cmds = cmds;
  }

  static parse(d: string): InkPath {
    return new InkPath(parseString(d));
  }

  /** `Path.to_absolute()`; H and V stay H and V. */
  toAbsolute(): InkPath {
    const out: Cmd[] = [];
    let previous: C = ZERO;
    let first: C = ZERO;
    for (const seg of this.cmds) {
      if (seg.letter === 'm' || seg.letter === 'M') first = cendPoint(seg, first, previous);
      out.push(toAbsoluteCmd(seg, previous));
      previous = cendPoint(seg, first, previous);
    }
    return new InkPath(out);
  }

  /** `Path.transform(m)`: H and V become L, relative commands stay relative, arcs stay arcs. */
  transform(m: InkMatrix): InkPath {
    const t = toTf(m);
    const out: Cmd[] = [];
    let previous: C = ZERO;
    let previousNew: C = ZERO;
    let startZone = true;
    let first: C = ZERO;
    let firstNew: C = ZERO;
    for (let seg of this.cmds) {
      // upstream quirk: `first` only moves at the start and after Z, not at each M.
      if (startZone) first = cendPoint(seg, first, previous);
      if ('hHvV'.includes(seg.letter)) {
        seg = { letter: 'L', arg1: cendPoint(seg, ZERO, previous) }; // to_line
      }
      const newSeg = isRelative(seg)
        ? toRelativeCmd(transformAbs(toAbsoluteCmd(seg, previous), t), previousNew)
        : transformAbs(seg, t);
      if (startZone) firstNew = cendPoint(newSeg, firstNew, previousNew);
      out.push(newSeg);
      previous = cendPoint(seg, first, previous);
      previousNew = cendPoint(newSeg, firstNew, previousNew);
      startZone = seg.letter === 'z' || seg.letter === 'Z';
    }
    return new InkPath(out);
  }

  /** `str(Path)`: numbers in '.6g'. */
  toString(): string {
    return this.cmds.map(cmdToString).join(' ');
  }

  /** `CubicSuperPath(path)`. */
  toSuperpath(): Superpath {
    const sp: Superpath = [];
    let closed = true;
    let prev: C = ZERO;
    let prevPrev: C = ZERO;
    const firstOf = (): C => {
      const node = sp[sp.length - 1]?.[0];
      return node ? mkc(node[0][0], node[0][1]) : ZERO;
    };
    const append = (command: Cmd): void => {
      if (command.letter === 'm' || command.letter === 'M') {
        const carg = cendPoint(command, firstOf(), prev);
        const arg = c2t(carg);
        sp.push([[[...arg], [...arg], [...arg]]]);
        prev = prevPrev = carg;
        closed = false;
        return;
      }
      if ((command.letter === 'z' || command.letter === 'Z') && sp.length > 0) {
        // upstream quirk: the subpath is not marked closed, so a command after Z without an
        // M continues it.
        const sub = sp[sp.length - 1]!;
        const n0 = sub[0]!;
        sub.push([[...n0[0]], [...n0[1]], [...n0[2]]]);
        prev = firstOf();
        return;
      }
      if (command.letter === 'a' || command.letter === 'A') {
        for (const curve of arcToCurves(command, prev)) append(curve);
        return;
      }
      if (closed) {
        closed = false;
        sp.push([]);
      }
      const [cp1, cp2, cp3] = ccurvePoints(command, ZERO, prev, prevPrev) as [C, C, C];
      prev = cp3;
      if (command.letter !== 'Q' && command.letter !== 'T') {
        prevPrev = cp2;
      } else {
        // upstream quirk: evaluated with `prev` already moved to the new end point, and only
        // for absolute Q and T (q and t keep the cubic's second control point).
        prevPrev = ccontrolPoints(command, ZERO, prev, prevPrev)[0]!;
      }
      const sub = sp[sp.length - 1]!;
      if (sub.length > 0) sub[sub.length - 1]![2] = c2t(cp1);
      sub.push([c2t(cp2), c2t(cp3), c2t(cp3)]);
    };
    for (const cmd of this.cmds) append(cmd);
    return sp;
  }

  /** `Path.bounding_box()` as [minX, minY, maxX, maxY]. Throws for an empty path. */
  boundingBox(): [number, number, number, number] {
    if (this.cmds.length === 0) throw new Error('an empty path has no bounding box');
    let previous: C = ZERO;
    let prevPrev: C = ZERO;
    let first: C = ZERO;
    let bbox: BBox | undefined;
    for (const seg of this.cmds) {
      if ('zZmM'.includes(seg.letter)) first = cendPoint(seg, first, previous);
      if (!bbox) {
        bbox = { x: Interval.of(first[0]), y: Interval.of(first[1]) };
      } else {
        updateBoundingBox(seg, first, prevPrev, previous, bbox);
      }
      if ('ctqsCTQS'.includes(seg.letter)) {
        const cps = ccontrolPoints(seg, first, previous, prevPrev);
        prevPrev = cps[cps.length - 2]!;
      }
      previous = cendPoint(seg, first, previous);
    }
    const b = bbox!;
    return [b.x.minimum, b.y.minimum, b.x.maximum, b.y.maximum];
  }
}

// ---------------------------------------------------------------------------------------------
// Superpath to path data (the bundle's `d`; not inkex's '.6g' writer)

const num = (v: number): string => String(v);

/**
 * Absolute M/L/C/Z with shortest round-trip numbers: a segment whose handles are both
 * retracted (equal to their nodes) is `L`, and such a last segment back to the subpath's start
 * is `Z`; anything else is `C`.
 */
export function superpathToD(sp: Superpath): string {
  const parts: string[] = [];
  for (const sub of sp) {
    let previous: [Pt2, Pt2, Pt2] | undefined;
    for (let i = 0; i < sub.length; i++) {
      const segment = sub[i]!;
      if (!previous) {
        parts.push(`M ${num(segment[1][0])} ${num(segment[1][1])}`);
      } else {
        const handleFree =
          previous[2][0] === previous[1][0] &&
          previous[2][1] === previous[1][1] &&
          segment[0][0] === segment[1][0] &&
          segment[0][1] === segment[1][1];
        if (handleFree) {
          const start = sub[0]![1];
          if (i === sub.length - 1 && segment[1][0] === start[0] && segment[1][1] === start[1]) {
            parts.push('Z');
          } else {
            parts.push(`L ${num(segment[1][0])} ${num(segment[1][1])}`);
          }
        } else {
          parts.push(
            `C ${num(previous[2][0])} ${num(previous[2][1])} ${num(segment[0][0])} ` +
              `${num(segment[0][1])} ${num(segment[1][0])} ${num(segment[1][1])}`,
          );
        }
      }
      previous = segment;
    }
  }
  return parts.join(' ');
}
