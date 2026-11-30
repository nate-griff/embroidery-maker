// Little-endian byte helpers shared by the format writers and readers.
export class ByteWriter {
  private buf: number[] = [];

  get length(): number {
    return this.buf.length;
  }

  u8(v: number): this {
    this.buf.push(v & 0xff);
    return this;
  }

  u16le(v: number): this {
    return this.u8(v).u8(v >> 8);
  }

  i16le(v: number): this {
    return this.u16le(v & 0xffff);
  }

  u32le(v: number): this {
    return this.u8(v)
      .u8(v >>> 8)
      .u8(v >>> 16)
      .u8(v >>> 24);
  }

  i32le(v: number): this {
    return this.u32le(v >>> 0);
  }

  /** Writes `s` truncated or padded with `pad` to exactly `len` bytes (chars are cut to 8 bits). */
  ascii(s: string, len: number, pad = ' '): this {
    const padCode = pad.charCodeAt(0);
    for (let i = 0; i < len; i++) this.u8(i < s.length ? s.charCodeAt(i) : padCode);
    return this;
  }

  /** Writes `n` copies of `value`. */
  pad(n: number, value = 0): this {
    for (let i = 0; i < n; i++) this.u8(value);
    return this;
  }

  bytes(): Uint8Array {
    return Uint8Array.from(this.buf);
  }
}

export class ByteReader {
  private pos = 0;

  constructor(private readonly data: Uint8Array) {}

  get position(): number {
    return this.pos;
  }

  get remaining(): number {
    return this.data.length - this.pos;
  }

  private need(n: number): void {
    if (n < 0 || this.pos + n > this.data.length) {
      throw new RangeError(`read of ${n} bytes at ${this.pos} exceeds length ${this.data.length}`);
    }
  }

  u8(): number {
    this.need(1);
    return this.data[this.pos++]!;
  }

  u16le(): number {
    const lo = this.u8();
    return lo | (this.u8() << 8);
  }

  i16le(): number {
    return (this.u16le() << 16) >> 16;
  }

  u32le(): number {
    const lo = this.u16le();
    return (lo | (this.u16le() << 16)) >>> 0;
  }

  i32le(): number {
    return this.u32le() | 0;
  }

  ascii(len: number): string {
    this.need(len);
    let s = '';
    for (let i = 0; i < len; i++) s += String.fromCharCode(this.data[this.pos++]!);
    return s;
  }

  skip(n: number): this {
    this.need(n);
    this.pos += n;
    return this;
  }

  bytes(len: number): Uint8Array {
    this.need(len);
    const out = this.data.slice(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }
}
