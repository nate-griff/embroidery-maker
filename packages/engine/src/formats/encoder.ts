// Ported from pyembroidery 1.5.1 EmbEncoder.py (MIT)
import type { StitchPlan, StitchRecord } from '../plan/types';

export interface EncodeOptions {
  /** Longest allowed stitch (per axis, 0.1 mm); longer stitches are split into equal parts. */
  maxStitch: number;
  /** Longest allowed jump (per axis, 0.1 mm); longer jumps are split into equal parts. */
  maxJump: number;
  /** 'command' keeps trim records, 'jumps' turns each into zero-sum jumps, 'none' drops them. */
  trimMode: 'command' | 'jumps' | 'none';
  /** Jumps per trim in 'jumps' mode (pyembroidery DST `trim_at`, default 3, minimum 2). */
  jumpsPerTrim?: number;
  /** 'command' keeps color records, 'stop' turns them into stop records. */
  colorMode: 'command' | 'stop';
}

/**
 * Subset of EmbEncoder.Transcoder.transcode: normalizes command order and splits long moves.
 * Differences from pyembroidery: long stitches are split into stitches (its default splits into
 * jumps), the final trim before END is always added, and tie-on/off, sequins and matrices are not
 * ported. The result always ends with exactly one 'end' record.
 */
export function encode(plan: StitchPlan, opts: EncodeOptions): StitchRecord[] {
  const out: StitchRecord[] = [];
  let nx = 0;
  let ny = 0;
  let trimmed = true; // pyembroidery state_trimmed: nothing sewn since the last trim/color/stop
  let seenColor = false;

  const add = (cmd: StitchRecord['cmd'], x = nx, y = ny): void => {
    out.push({ x, y, cmd });
    nx = x;
    ny = y;
  };

  // interpolate_gap_stitches: only the points strictly between the needle and (x1, y1).
  const gap = (x1: number, y1: number, max: number, cmd: 'stitch' | 'jump'): void => {
    const dx = x1 - nx;
    const dy = y1 - ny;
    if (Math.abs(dx) <= max && Math.abs(dy) <= max) return;
    const steps = Math.max(Math.ceil(Math.abs(dx) / max), Math.ceil(Math.abs(dy) / max));
    const x0 = nx;
    const y0 = ny;
    for (let q = 1; q < steps; q++) {
      add(cmd, Math.round(x0 + (dx * q) / steps), Math.round(y0 + (dy * q) / steps));
    }
  };

  const trim = (): void => {
    if (trimmed) return;
    trimmed = true;
    if (opts.trimMode === 'none') return;
    if (opts.trimMode === 'command') {
      add('trim');
      return;
    }
    // DstWriter: +2, then alternating -4/+4 steps, then half the last delta; sums to zero.
    const n = Math.max(2, opts.jumpsPerTrim ?? 3);
    const x0 = nx;
    const y0 = ny;
    let delta = -4;
    let cx = x0;
    let cy = y0;
    const step = (d: number): void => {
      cx += d;
      cy += d;
      add('jump', cx, cy);
    };
    step(-delta / 2);
    for (let p = 1; p < n - 1; p++) {
      step(delta);
      delta = -delta;
    }
    step(delta / 2);
  };

  for (const r of plan.records) {
    if (r.cmd === 'stitch') {
      if (trimmed) {
        trimmed = false;
        seenColor = true; // the first stitch also claims the initial thread (order index 0)
        gap(r.x, r.y, opts.maxJump, 'jump');
        add('stitch', r.x, r.y);
      } else {
        gap(r.x, r.y, opts.maxStitch, 'stitch');
        add('stitch', r.x, r.y);
      }
    } else if (r.cmd === 'jump') {
      gap(r.x, r.y, opts.maxJump, 'jump');
      add('jump', r.x, r.y);
    } else if (r.cmd === 'trim') {
      trim();
    } else if (r.cmd === 'color') {
      // The first color record only selects the initial thread; it is not a change.
      if (seenColor) add(opts.colorMode === 'stop' ? 'stop' : 'color');
      seenColor = true;
      trimmed = true;
    } else if (r.cmd === 'stop') {
      add('stop');
      trimmed = true;
    } else {
      break; // 'end'
    }
  }
  trim();
  add('end');
  return out;
}
