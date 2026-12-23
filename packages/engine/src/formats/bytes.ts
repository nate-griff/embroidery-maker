// Little- and big-endian byte helpers shared by the format writers and readers.
/** Scratch view for `f32le`, shared by every writer (JS is single threaded; #3). */
const F32 = new DataView(new ArrayBuffer(4));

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

  u16be(v: number): this {
    return this.u8(v >> 8).u8(v);
  }

  u24be(v: number): this {
    return this.u8(v >>> 16)
      .u8(v >>> 8)
      .u8(v);
  }

  u32be(v: number): this {
    return this.u8(v >>> 24)
      .u8(v >>> 16)
      .u8(v >>> 8)
      .u8(v);
  }

  i32be(v: number): this {
    return this.u32be(v >>> 0);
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

  u24le(v: number): this {
    return this.u8(v)
      .u8(v >>> 8)
      .u8(v >>> 16);
  }

  /** IEEE 754 single precision, little-endian (Python struct '<f'). */
  f32le(v: number): this {
    F32.setFloat32(0, v, true);
    for (let i = 0; i < 4; i++) this.u8(F32.getUint8(i));
    return this;
  }

  /** Overwrites already written bytes at `at` with `v` as an `n`-byte little-endian integer. */
  patchLE(at: number, v: number, n: 2 | 3 | 4): this {
    if (at < 0 || at + n > this.buf.length) throw new RangeError(`patch at ${at} is out of range`);
    for (let i = 0; i < n; i++) this.buf[at + i] = Math.floor(v / 2 ** (8 * i)) & 0xff;
    return this;
  }

  /** Overwrites already written bytes at `at` with `v` as a 4-byte big-endian integer. */
  patchU32be(at: number, v: number): this {
    if (at < 0 || at + 4 > this.buf.length) throw new RangeError(`patch at ${at} is out of range`);
    for (let i = 0; i < 4; i++) this.buf[at + i] = (v >>> (8 * (3 - i))) & 0xff;
    return this;
  }

  /** Appends raw bytes. */
  raw(data: ArrayLike<number>): this {
    for (let i = 0; i < data.length; i++) this.u8(data[i]!);
    return this;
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

  u16be(): number {
    const hi = this.u8();
    return (hi << 8) | this.u8();
  }

  u32be(): number {
    const hi = this.u16be();
    return ((hi << 16) | this.u16be()) >>> 0;
  }

  i32be(): number {
    return this.u32be() | 0;
  }

  u32le(): number {
    const lo = this.u16le();
    return (lo | (this.u16le() << 16)) >>> 0;
  }

  i32le(): number {
    return this.u32le() | 0;
  }

  u24le(): number {
    const lo = this.u16le();
    return lo | (this.u8() << 16);
  }

  u24be(): number {
    const hi = this.u8();
    return (hi << 16) | (this.u8() << 8) | this.u8();
  }

  /** Moves to absolute offset `pos` (0..length). */
  seek(pos: number): this {
    if (pos < 0 || pos > this.data.length) {
      throw new RangeError(`seek to ${pos} is outside length ${this.data.length}`);
    }
    this.pos = pos;
    return this;
  }

  ascii(len: number): string {
    this.need(len);
    let s = '';
    for (let i = 0; i < len; i++) s += String.fromCharCode(this.data[this.pos++]!);
    return s;
  }

  /**
   * Reads `len` bytes of UTF-8. Malformed input (bad lead or continuation bytes, truncated,
   * overlong or surrogate sequences) becomes U+FFFD, one per byte that cannot start a character.
   */
  utf8(len: number): string {
    const b = this.bytes(len);
    let s = '';
    for (let i = 0; i < b.length;) {
      const c = b[i]!;
      // Continuation bytes for a lead byte; C0, C1 and F5..FF never start a character.
      const n =
        c < 0x80
          ? 0
          : c >= 0xc2 && c < 0xe0
            ? 1
            : c >= 0xe0 && c < 0xf0
              ? 2
              : c >= 0xf0 && c < 0xf5
                ? 3
                : -1;
      let cp = n === 0 ? c : n > 0 ? c & (0x3f >> n) : -1;
      for (let k = 1; k <= n && cp >= 0; k++) {
        const cc = b[i + k];
        cp = cc !== undefined && (cc & 0xc0) === 0x80 ? (cp << 6) | (cc & 0x3f) : -1;
      }
      const shortest = [0, 0x80, 0x800, 0x10000][n] ?? 0;
      const ok = cp >= shortest && cp <= 0x10ffff && !(cp >= 0xd800 && cp < 0xe000);
      s += ok ? String.fromCodePoint(cp) : '\ufffd';
      i += ok ? n + 1 : 1;
    }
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
