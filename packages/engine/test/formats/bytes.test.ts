import { describe, expect, it } from 'vitest';
import { ByteWriter } from '../../src/formats/bytes';

describe('ByteWriter.f32le', () => {
  it('writes IEEE single precision little-endian, call after call (#3: one scratch view)', () => {
    const values = [0, 1, -1.5, 3.14159, 1e-7, -0, 65504, Number.MAX_VALUE];
    const w = new ByteWriter();
    for (const v of values) w.f32le(v);
    const want: number[] = [];
    for (const v of values) {
      const view = new DataView(new ArrayBuffer(4));
      view.setFloat32(0, v, true);
      for (let i = 0; i < 4; i++) want.push(view.getUint8(i));
    }
    expect(Array.from(w.bytes())).toEqual(want);
    expect(Array.from(new ByteWriter().f32le(1).bytes())).toEqual([0, 0, 0x80, 0x3f]);
  });
});
