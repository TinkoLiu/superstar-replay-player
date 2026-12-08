import { test } from "vitest";
import assert from "node:assert/strict";
import { SRP } from "../packages/core/src/index.ts";

const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const blob = (b) => Buffer.concat([u32(b.length), b]);
function packet(values = [7, 19, 15, 54, 0, 255]) {
  const header = Buffer.alloc(18);
  header.writeUInt16LE(13);
  header.writeUInt32LE(2205, 6);
  return Buffer.concat([
    header,
    u16(values.length),
    ...values.map((v, i) => Buffer.concat([u32(i * 512), u16(9), Buffer.from([24, 1, v])])),
  ]);
}
function fixture(version = 6) {
  const header = Buffer.alloc(version === 9 ? 131 : 127);
  header.set(Buffer.from("5353525006000d01", "hex"));
  header[4] = version;
  header.write("Player", 33);
  header.writeUInt32LE(123, 119);
  header.writeUInt32LE(456, 123);
  const aux = Buffer.concat([
    Buffer.alloc(42),
    Buffer.from("4d546864000000060000000101e04d54726b0000000400ff2f00", "hex"),
  ]);
  aux[41] = 1;
  aux[0] = aux.subarray(1).reduce((a, b) => a + b, 0) & 255;
  const event = packet();
  const appearance = Buffer.from(Array.from({ length: 161 }, (_, i) => i));
  const extra = Buffer.alloc(62);
  extra.writeUInt32LE(12345, 30);
  const bytes = Buffer.concat([
    header,
    blob(Buffer.from("First")),
    blob(Buffer.from("Second")),
    Buffer.alloc(4),
    u32(1),
    u32(1),
    Buffer.alloc(24),
    ...Array.from({ length: 6 }, () => blob(Buffer.alloc(0))),
    version === 9 ? Buffer.from([3, 11, 22, 33, 0]) : Buffer.alloc(0),
    appearance,
    appearance,
    extra,
    extra,
    blob(aux),
    blob(aux),
    u16(event.length),
    u32(event.length),
    u32(event.length),
    u16(event.length),
    u16(0),
    u16(0),
    event,
    u16(event.length),
    u16(event.length),
    u16(0),
    u16(0),
    event,
  ]);
  return { bytes, aux, event };
}
const parse = (b) => SRP.parse(Uint8Array.from(b).buffer);

test.each([6, 9])(
  "2009 version %i adapts plain MIDI and both streams without changing input",
  (version) => {
    const { bytes } = fixture(version),
      original = Buffer.from(bytes);
    const result = parse(bytes);
    assert.deepEqual(bytes, original);
    assert.equal(result.metadata.sourceVersion, version);
    assert.deepEqual(result.metadata.titles, ["First", "Second"]);
    assert.deepEqual(result.metadata.songIds, [123, 456]);
    assert.equal(result.metadata.names[0], "Player");
    assert.equal(result.metadata.settlement.players[0].total, 12345);
    assert.equal(result.scores.length, 2);
    assert.equal(result.streams.length, 2);
    for (const stream of result.streams)
      assert.deepEqual(
        stream.records.map((r) => r.changes[0].value),
        [0, 16, 32, 48, 64, 255],
      );
    const download = (name) => result.downloads.find((d) => d.name === name).bytes;
    assert.deepEqual(
      Buffer.from(download("header.bin")),
      original.subarray(0, version === 9 ? 131 : 127),
    );
    const a = download("appearance-0.bin");
    assert.equal(a.length, 120);
    assert.deepEqual([...a.subarray(12, 18)], [1, 0, 0, 0, 0, 0]);
    assert.deepEqual([...a.subarray(58, 66)], [0, 0, 0, 0, 95, 96, 97, 98]);
  },
);

test("legacy auxiliary checksums, lengths and version boundaries still reject corruption", () => {
  const { bytes, aux, event } = fixture();
  const brokenAux = Buffer.from(bytes);
  brokenAux[brokenAux.indexOf(aux)] ^= 1;
  assert.throws(() => parse(brokenAux), /辅助块校验失败/);
  const brokenEvent = Buffer.from(bytes);
  brokenEvent.writeUInt16LE(5, brokenEvent.indexOf(event) + 24);
  assert.throws(() => parse(brokenEvent), /事件记录长度无效/);
  assert.throws(() => parse(bytes.subarray(0, -1)), /数据截断/);
  const unsupported = Buffer.from(bytes);
  unsupported[4] = 7;
  assert.throws(() => parse(unsupported), /不支持的 SSRP 版本/);
  assert.throws(() => SRP.eventPacket(event, []), /不支持的 SRP 事件类型/);
});

test("all legacy animation ID boundaries match the native conversion", () => {
  const values = [6, 7, 12, 13, 14, 15, 18, 19, 28, 29, 53, 54, 63, 64, 255];
  const result = SRP.eventPacket(packet(values), Array(42).fill(0), 6);
  assert.deepEqual(
    result.records.map((r) => r.changes[0].value),
    [70, 0, 5, 255, 255, 32, 35, 16, 25, 255, 255, 48, 57, 255, 255],
  );
});
