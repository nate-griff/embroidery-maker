import { describe, expect, it } from 'vitest';
import { boundaryMask, boundaryMaskSteps } from '../../src/picture/cutout';
import {
  blurR,
  blurRSteps,
  components,
  dilate,
  dilateSteps,
  erode,
  findStrokes,
  kmeans,
  kmeansSteps,
  mergeSmall,
  modeFilter,
  mulberry32,
  rankFilter,
  rgbToLab,
  simplifyColors,
  simplifyColorsSteps,
  kuwaharaSteps,
  modeFilterSteps,
  mergeSmallSteps,
  smoothLabelsSteps,
  kuwahara,
  smoothLabels,
  simplifyPath,
} from '../../src/picture/raster';

describe('components', () => {
  it('labels two blobs of a 5x5 mask with their sizes and -1 elsewhere', () => {
    // prettier-ignore
    const m = Uint8Array.from([
      1, 1, 0, 0, 0,
      1, 0, 0, 0, 0,
      0, 0, 0, 0, 0,
      0, 0, 0, 1, 1,
      0, 0, 0, 1, 1,
    ]);
    const { lab, sizes } = components(m, 5, 5);
    expect(sizes).toEqual([3, 4]);
    expect(lab[0]).toBe(0);
    expect(lab[1]).toBe(0);
    expect(lab[5]).toBe(0);
    expect(lab[18]).toBe(1);
    expect(lab[24]).toBe(1);
    expect(lab[2]).toBe(-1);
    expect(lab[12]).toBe(-1);
    expect([...lab].filter((v) => v === -1)).toHaveLength(18);
  });
});

describe('dilate / erode', () => {
  it('dilate then erode closes a single-pixel hole', () => {
    const w = 7;
    const m = new Uint8Array(w * w).fill(1);
    m[3 * w + 3] = 0;
    const closed = erode(dilate(m, w, w, 1), w, w, 1);
    expect(closed[3 * w + 3]).toBe(1);
  });
});

describe('rgbToLab', () => {
  it('maps white to L 100 and black to L 0', () => {
    expect(rgbToLab(255, 255, 255)[0]).toBeCloseTo(100, 0);
    expect(Math.abs(rgbToLab(255, 255, 255)[0] - 100)).toBeLessThan(0.5);
    expect(Math.abs(rgbToLab(0, 0, 0)[0])).toBeLessThan(0.5);
  });
});

describe('kmeans', () => {
  it('splits two separated clouds, deterministically', () => {
    const pts: number[] = [];
    for (let i = 0; i < 20; i++) pts.push(i * 0.1, i * 0.05, 0);
    for (let i = 0; i < 20; i++) pts.push(100 + i * 0.1, 100 + i * 0.05, 100);
    const a = kmeans(Float32Array.from(pts), 3, 2, 1);
    const b = kmeans(Float32Array.from(pts), 3, 2, 1);
    expect([...a.assign]).toEqual([...b.assign]);
    expect([...a.centers]).toEqual([...b.centers]);
    const first = a.assign[0] as number;
    const second = a.assign[20] as number;
    expect(first).not.toBe(second);
    expect(a.assign.slice(0, 20).every((v) => v === first)).toBe(true);
    expect(a.assign.slice(20).every((v) => v === second)).toBe(true);
  });
});

describe('modeFilter', () => {
  it('replaces a lone pixel with its neighbours label', () => {
    const lab = new Int32Array(25).fill(1);
    lab[12] = 0;
    expect(modeFilter(lab, 5, 5)[12]).toBe(1);
  });
});

describe('mergeSmall', () => {
  const build = (speck: number): Int32Array => {
    const lab = new Int32Array(100).fill(1);
    for (const p of [44, 45, 46]) lab[p] = speck;
    return lab;
  };
  it('merges a 3-pixel speck into its surroundings', () => {
    const out = mergeSmall(build(0), 10, 10, 10, () => 50, false);
    expect([...out].every((v) => v === 1)).toBe(true);
  });
  it('keeps a speck at least 18 L darker than its surroundings', () => {
    const lab = build(0);
    const out = mergeSmall(lab, 10, 10, 10, (l) => (l === 0 ? 20 : 60), false);
    expect(out[45]).toBe(0);
    expect(lab[45]).toBe(0);
  });
});

describe('simplifyColors', () => {
  const make = () => {
    const w = 60;
    const rgb = new Uint8ClampedArray(w * w * 3);
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        const o = 3 * (y * w + x);
        if (x < 30) rgb[o] = 220;
        else rgb[o + 2] = 220;
      }
    }
    for (let i = 0; i < 25; i++) {
      const x = (i * 7 + 3) % w;
      const y = (i * 13 + 5) % w;
      const o = 3 * (y * w + x);
      rgb[o] = 0;
      rgb[o + 1] = 200;
      rgb[o + 2] = 0;
    }
    return { w, rgb, mask: new Uint8Array(w * w).fill(1) };
  };
  it('flattens to two colours split at x=30 with no tiny regions', () => {
    const { w, rgb, mask } = make();
    const { labels, k } = simplifyColors(rgb, mask, w, w, 2, 4);
    expect(k).toBeLessThanOrEqual(3);
    const left = labels[30 * w + 10] as number;
    const right = labels[30 * w + 50] as number;
    expect(left).not.toBe(right);
    for (let y = 0; y < w; y++) {
      expect(labels[y * w + 27]).toBe(left);
      expect(labels[y * w + 33]).toBe(right);
    }
    const counts = new Map<number, number>();
    for (const v of labels) counts.set(v, (counts.get(v) ?? 0) + 1);
    for (const n of counts.values()) expect(n).toBeGreaterThanOrEqual(6);
    let split = 0;
    for (let x = 0; x < w; x++) if (labels[30 * w + x] === left) split = x;
    expect(Math.abs(split - 29)).toBeLessThanOrEqual(1);
  });
  it('is deterministic', () => {
    const { w, rgb, mask } = make();
    const a = simplifyColors(rgb, mask, w, w, 2, 4);
    const b = simplifyColors(rgb, mask, w, w, 2, 4);
    expect([...a.labels]).toEqual([...b.labels]);
  });
  it('in steps, stops between its passes and ends with the same result (#126)', () => {
    const { w, rgb, mask } = make();
    const steps = simplifyColorsSteps(rgb, mask, w, w, 2, 4);
    let stops = 0;
    let r = steps.next();
    while (!r.done) {
      stops++;
      r = steps.next();
    }
    expect(stops).toBeGreaterThanOrEqual(8);
    const one = simplifyColors(rgb, mask, w, w, 2, 4);
    expect([...r.value.labels]).toEqual([...one.labels]);
    expect([...r.value.sm]).toEqual([...one.sm]);
    expect(r.value.k).toBe(one.k);
  });
  it('keeps nothing when fewer than 50 pixels are kept (#91)', () => {
    const { w, rgb } = make();
    const mask = new Uint8Array(w * w);
    for (let i = 0; i < 49; i++) mask[i] = 1;
    const r = simplifyColors(rgb, mask, w, w, 4, 4);
    expect(r.k).toBe(0);
    expect(r.labels.every((v) => v === -1)).toBe(true);
  });
  it('gives white its own colour when k-means left it out (#91)', () => {
    // red and blue halves with a white block of about 4 % of the picture: two colours asked for,
    // and k-means puts its two centres on the halves
    const w = 60;
    const rgb = new Uint8ClampedArray(w * w * 3);
    for (let y = 0; y < w; y++)
      for (let x = 0; x < w; x++) {
        const o = 3 * (y * w + x);
        const white = x >= 6 && x < 18 && y >= 24 && y < 36;
        rgb.set(white ? [255, 255, 255] : x < 30 ? [200, 30, 30] : [30, 30, 200], o);
      }
    const mask = new Uint8Array(w * w).fill(1);
    const r = simplifyColors(rgb, mask, w, w, 2, 1);
    expect(r.k).toBe(3);
    const white = r.labels[30 * w + 12] as number;
    expect(white).not.toBe(r.labels[30 * w + 3]);
    expect(white).not.toBe(r.labels[30 * w + 50]);
    expect(
      rgbToLab(
        r.sm[3 * (30 * w + 12)]!,
        r.sm[3 * (30 * w + 12) + 1]!,
        r.sm[3 * (30 * w + 12) + 2]!,
      )[0],
    ).toBeGreaterThan(86);
  });
});

describe('kuwahara (#91)', () => {
  it('keeps unrounded means, so a second pass reads the first one exactly (legacy Float32)', () => {
    // a 1 px checker: every window mean is a fraction
    const w = 7;
    const rgb = new Uint8ClampedArray(3 * w * w).map((_, i) => (Math.floor(i / 3) % 2 ? 255 : 0));
    const once = kuwahara(rgb, w, w, 1);
    expect(once).toBeInstanceOf(Float32Array);
    expect([...once].some((v) => !Number.isInteger(v))).toBe(true);
    const twice = kuwahara(once, w, w, 1);
    const rounded = kuwahara(Uint8ClampedArray.from(once), w, w, 1);
    expect([...twice]).not.toEqual([...rounded]);
  });
});

describe('the picture passes in steps (#110)', () => {
  const count = <T>(g: Generator<void, T, void>): [number, T] => {
    let n = 0;
    for (;;) {
      const r = g.next();
      if (r.done) return [n, r.value];
      n++;
    }
  };
  it('stop inside each pass, every few dozen rows, and give the same result', () => {
    const w = 30;
    const h = 200;
    const rgb = new Uint8ClampedArray(3 * w * h).map((_, i) => (i * 37) % 251);
    const pts = Float32Array.from({ length: 3 * 500 }, (_, i) => (i * 7919) % 101);
    const [cn, c] = count(kmeansSteps(pts, 3, 4, 7));
    expect(cn).toBeGreaterThanOrEqual(3 + 16); // each seed after the first, then each iteration (#135)
    const one = kmeans(pts, 3, 4, 7);
    expect([...c.centers]).toEqual([...one.centers]);
    expect([...c.assign]).toEqual([...one.assign]);
    const [kn, k] = count(kuwaharaSteps(rgb, w, h, 2));
    expect(kn).toBeGreaterThanOrEqual(3 + 3); // the three channels' sums, then bands of rows
    expect([...k]).toEqual([...kuwahara(rgb, w, h, 2)]);
    const lab = new Int32Array(w * h).map((_, i) => (i * 7) % 3);
    const [mn, m] = count(modeFilterSteps(lab, w, h));
    expect(mn).toBeGreaterThanOrEqual(3);
    expect([...m]).toEqual([...modeFilter(lab, w, h)]);
    const [sn, sm] = count(smoothLabelsSteps(lab, w, h, 1, 3));
    expect(sn).toBeGreaterThanOrEqual(3); // one stop per label
    expect([...sm]).toEqual([...smoothLabels(lab, w, h, 1, 3)]);
    const [gn, g] = count(mergeSmallSteps(lab, w, h, 10, () => 50, false));
    expect(gn).toBeGreaterThanOrEqual(1);
    expect([...g]).toEqual([...mergeSmall(lab, w, h, 10, () => 50, false)]);
  });
});

describe('simplifyColors on thin line art (#94)', () => {
  // The review script's line drawing: a diagonal, a vertical, a circle and a wave, ~3 px wide,
  // dark grey on white, 400 px square.
  const S = 400;
  const lineArt = () => {
    const rgb = new Uint8ClampedArray(3 * S * S).fill(255);
    const line = new Uint8Array(S * S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const on =
          Math.abs(y - (60 + x * 0.5)) < 1.5 ||
          Math.abs(x - 200) < 1.5 ||
          Math.abs(Math.hypot(x - 200, y - 220) - 90) < 1.5 ||
          Math.abs(y - (320 + 20 * Math.sin(x / 20))) < 1.5;
        if (on) {
          rgb.fill(20, 3 * (y * S + x), 3 * (y * S + x) + 3);
          line[y * S + x] = 1;
        }
      }
    }
    return { rgb, line, mask: new Uint8Array(S * S).fill(1) };
  };
  const keptShare = (labels: Int32Array, line: Uint8Array): number => {
    const paper = labels[5 * S + 5] as number;
    let n = 0;
    let kept = 0;
    for (let i = 0; i < line.length; i++) {
      if (!line[i]) continue;
      n++;
      if (labels[i] !== paper) kept++;
    }
    return kept / n;
  };
  for (const simp of [1, 4, 8]) {
    it(`keeps the lines at simplicity ${simp}`, () => {
      const { rgb, line, mask } = lineArt();
      const { labels } = simplifyColors(rgb, mask, S, S, 5, simp);
      expect(keptShare(labels, line)).toBeGreaterThan(0.9);
    });
  }
  it('keeps every stroke in one piece of one colour', () => {
    const { rgb, line, mask } = lineArt();
    const { labels } = simplifyColors(rgb, mask, S, S, 5, 4);
    const paper = labels[5 * S + 5] as number;
    const ink = new Uint8Array(S * S);
    for (let i = 0; i < ink.length; i++) ink[i] = labels[i] !== paper ? 1 : 0;
    const { sizes } = components(ink, S, S);
    // the four strokes cross one another: one connected drawing, no specks
    expect(sizes).toHaveLength(1);
    const inkLabels = new Set<number>();
    for (let i = 0; i < ink.length; i++) if (ink[i]) inkLabels.add(labels[i] as number);
    expect(inkLabels.size).toBe(1);
    // and the ink stays about as thin as the drawn lines
    let nInk = 0;
    let nLine = 0;
    for (let i = 0; i < ink.length; i++) {
      nInk += ink[i] as number;
      nLine += line[i] as number;
    }
    expect(nInk).toBeLessThan(1.5 * nLine);
  });
  it('keeps the paper between two lines crossing at a shallow angle (#102)', () => {
    // the wave crosses the bottom of the circle twice close together: the paper between them used
    // to turn to ink, so the crossing sewed as a heavy blob
    const { rgb, line, mask } = lineArt();
    const { labels } = simplifyColors(rgb, mask, S, S, 5, 4);
    const paper = labels[5 * S + 5] as number;
    let nInk = 0;
    let nLine = 0;
    for (let y = 290; y < 330; y++) {
      for (let x = 170; x < 260; x++) {
        const i = y * S + x;
        if (labels[i] !== paper) nInk++;
        nLine += line[i] as number;
      }
    }
    expect(nInk).toBeLessThan(1.15 * nLine); // 1.28 before the fix
  });
  it('keeps a small lens of paper closed in by two crossing lines (#102)', () => {
    // two ring outlines that overlap a little: the paper between their crossings is a small piece
    const rgb = new Uint8ClampedArray(3 * S * S).fill(255);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const on =
          Math.abs(Math.hypot(x - 150, y - 200) - 60) < 1.5 ||
          Math.abs(Math.hypot(x - 262, y - 200) - 60) < 1.5;
        if (on) rgb.fill(20, 3 * (y * S + x), 3 * (y * S + x) + 3);
      }
    }
    const { labels } = simplifyColors(rgb, new Uint8Array(S * S).fill(1), S, S, 5, 4);
    const paper = labels[5 * S + 5] as number;
    expect(labels[200 * S + 206]).toBe(paper);
    expect(labels[190 * S + 206]).toBe(paper);
  });
  it('leaves a noisy photo-like gradient alone (no strokes found)', () => {
    const w = 120;
    const rgb = new Uint8ClampedArray(3 * w * w);
    const rnd = mulberry32(7);
    const noise = () => Math.round((rnd() - 0.5) * 30);
    for (let y = 0; y < w; y++)
      for (let x = 0; x < w; x++)
        rgb.set([2 * x + noise(), 100 + y + noise(), 200 - x + noise()], 3 * (y * w + x));
    const mask = new Uint8Array(w * w).fill(1);
    const a = simplifyColors(rgb, mask, w, w, 4, 4);
    expect(findStrokes(rgb, mask, w, w, 4).some((v) => v)).toBe(false);
    expect(a.k).toBeGreaterThan(0);
  });
});

describe('rankFilter', () => {
  it('matches a plain square max / min filter, edges clipped', () => {
    const rnd = mulberry32(3);
    for (const [w, h, r] of [
      [17, 11, 1],
      [23, 19, 3],
      [9, 30, 5],
      [5, 4, 7],
    ] as const) {
      const src = Float32Array.from({ length: w * h }, () => Math.round(rnd() * 100));
      for (const max of [true, false]) {
        const got = rankFilter(src, w, h, r, max);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            let v = max ? -Infinity : Infinity;
            for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++)
              for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++)
                v = max
                  ? Math.max(v, src[yy * w + xx] as number)
                  : Math.min(v, src[yy * w + xx] as number);
            expect(got[y * w + x]).toBe(v);
          }
        }
      }
    }
  });
});

describe('findStrokes', () => {
  it('finds a 3 px dark line and not a 40 px dark block beside it', () => {
    const w = 100;
    const rgb = new Uint8ClampedArray(3 * w * w).fill(255);
    for (let y = 10; y < 90; y++) {
      for (let x = 20; x < 23; x++) rgb.fill(0, 3 * (y * w + x), 3 * (y * w + x) + 3);
      for (let x = 50; x < 90; x++) rgb.fill(0, 3 * (y * w + x), 3 * (y * w + x) + 3);
    }
    const s = findStrokes(rgb, new Uint8Array(w * w).fill(1), w, w, 4);
    expect(s[50 * w + 21]).toBe(1);
    expect(s[50 * w + 70]).toBe(0);
    expect(s[50 * w + 50]).toBe(0);
    expect(s[50 * w + 35]).toBe(0);
  });
  it('finds a thin light line on a dark ground', () => {
    const w = 80;
    const rgb = new Uint8ClampedArray(3 * w * w).fill(10);
    for (let y = 5; y < 75; y++) rgb.fill(250, 3 * (y * w + 40), 3 * (y * w + 40) + 6);
    const s = findStrokes(rgb, new Uint8Array(w * w).fill(1), w, w, 4);
    expect(s[40 * w + 40]).toBe(1);
    expect(s[40 * w + 20]).toBe(0);
  });
  it('drops lone specks smaller than the given size', () => {
    const w = 60;
    const rgb = new Uint8ClampedArray(3 * w * w).fill(255);
    rgb.fill(0, 3 * (30 * w + 30), 3 * (30 * w + 30) + 3);
    const s = findStrokes(rgb, new Uint8Array(w * w).fill(1), w, w, 4, 10);
    expect(s.some((v) => v)).toBe(false);
  });
});

describe('simplifyPath', () => {
  it('keeps two points of a straight line', () => {
    const pts: [number, number][] = Array.from({ length: 10 }, (_, i) => [i, 2 * i]);
    expect(simplifyPath(pts, 0.5)).toHaveLength(2);
  });
  it('keeps three points of an L', () => {
    const pts: [number, number][] = [];
    for (let i = 0; i <= 5; i++) pts.push([i, 0]);
    for (let i = 1; i <= 5; i++) pts.push([5, i]);
    expect(simplifyPath(pts, 0.5)).toEqual([
      [0, 0],
      [5, 0],
      [5, 5],
    ]);
  });
});

describe('banded steps (#95)', () => {
  // an odd-sized label map with a few regions and some empty (-1) pixels
  const w = 37;
  const h = 23;
  const labels = new Int32Array(w * h).map((_, i) => {
    const x = i % w;
    const y = Math.floor(i / w);
    return (x * 3 + y * 5) % 11 < 2 ? -1 : Math.floor(x / 9) + 4 * Math.floor(y / 7);
  });
  const drain = <T>(g: Generator<void, T, void>): [T, number] => {
    let stops = 0;
    for (;;) {
      const r = g.next();
      if (r.done) return [r.value, stops];
      stops++;
    }
  };

  for (const px of [1, 50, 400, 1 << 16]) {
    it(`boundaryMaskSteps, dilateSteps and blurRSteps match the one-go passes (px = ${px})`, () => {
      const [mask, s1] = drain(boundaryMaskSteps(labels, w, h, px));
      expect(mask).toEqual(boundaryMask(labels, w, h));
      const [thick, s2] = drain(dilateSteps(mask, w, h, 1, px));
      expect(thick).toEqual(dilate(mask, w, h, 1));
      const [soft, s3] = drain(blurRSteps(thick, w, h, 1, px));
      expect(soft).toEqual(blurR(Float32Array.from(thick), w, h, 1));
      if (px === 1) expect([s1, s2, s3]).toEqual([h, h + w, 1 + 3 * (h + w)]);
    });
  }
});
