import type { Bytes } from "./types.ts";

// Shared by the worker and the Node self-check; no DOM or network access.
export const rate = 22050;
const gbk = new TextDecoder("gbk");

export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export const text = (bytes: Bytes) => gbk.decode(bytes).replace(/\0.*$/s, "");
export const hex = (bytes: Bytes) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export function join(parts: Bytes[]) {
  const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    result.set(p, offset);
    offset += p.length;
  }
  return result;
}

export class Reader {
  bytes: Bytes;
  pos: number;
  view: DataView<ArrayBuffer>;
  constructor(bytes: Bytes) {
    this.bytes = bytes;
    this.pos = 0;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  take(n: number) {
    check(
      Number.isSafeInteger(n) && n >= 0 && n <= this.bytes.length - this.pos,
      `数据截断：偏移 ${this.pos}，需要 ${n} 字节`,
    );
    const b = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return b;
  }
  u8() {
    return this.take(1)[0];
  }
  u16(be = false) {
    const p = this.pos;
    this.take(2);
    return this.view.getUint16(p, !be);
  }
  u32(be = false) {
    const p = this.pos;
    this.take(4);
    return this.view.getUint32(p, !be);
  }
  blob() {
    return this.take(this.u32());
  }
  eof() {
    check(this.pos === this.bytes.length, `未消费的数据：${this.bytes.length - this.pos} 字节`);
  }
}
