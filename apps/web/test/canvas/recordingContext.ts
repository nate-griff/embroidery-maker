import type { TextMeasurer } from '../../src/canvas/textLayout';

export interface Call {
  op: string;
  args: unknown[];
  /** The style properties as they were when the call was made (save and restore are not tracked). */
  state: {
    fillStyle: unknown;
    strokeStyle: unknown;
    lineWidth: unknown;
    dash: number[];
    font: unknown;
  };
}

export interface Recorder {
  ctx: CanvasRenderingContext2D;
  calls: Call[];
  /** Calls of one operation, in order. */
  of(op: string): Call[];
}

/** A CanvasRenderingContext2D look-alike that logs every call; `measureText` comes from the measurer. */
export function recordingContext(measure: TextMeasurer): Recorder {
  const calls: Call[] = [];
  const props: Record<string, unknown> = {
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '10px sans-serif',
  };
  let dash: number[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(_t, name: string) {
      if (name in props) return props[name];
      if (name === 'measureText')
        return (t: string) => ({ width: measure.width(t, String(props.font)) });
      return (...args: unknown[]) => {
        if (name === 'setLineDash') dash = (args[0] as number[]).slice();
        calls.push({
          op: name,
          args,
          state: {
            fillStyle: props.fillStyle,
            strokeStyle: props.strokeStyle,
            lineWidth: props.lineWidth,
            dash,
            font: props.font,
          },
        });
      };
    },
    set(_t, name: string, value) {
      props[name] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, of: (op) => calls.filter((c) => c.op === op) };
}

/** The recording context, with a `canvas` property the drawing code can read the size from. */
export function withCanvas(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
): RenderingContext {
  return new Proxy(ctx as object, {
    get: (t, k) => (k === 'canvas' ? canvas : Reflect.get(t, k)),
    set: (t, k, v) => Reflect.set(t, k, v),
  }) as unknown as RenderingContext;
}
