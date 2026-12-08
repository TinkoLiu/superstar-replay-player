import { test } from "vitest";
import assert from "node:assert/strict";
import { SRP } from "../packages/core/src/index.ts";

// Source layouts from the client's 0x44EA10 / 0x455700 conversion dispatch.
const layouts = [
  [0x01160011, 132, 120, 72],
  [0x01070000, 121, 265, 58],
  [0x01090002, 125, 332, 86],
  [0x010a0003, 125, 332, 87],
  [0x010b0005, 126, 161, 62],
  [0x010c0005, 126, 161, 62],
  [0x010d0006, 127, 161, 62],
  [0x010d0009, 131, 161, 62],
  [0x010d000b, 131, 161, 63],
  [0x010e000c, 131, 111, 63],
  [0x010f000d, 131, 115, 63],
  [0x0114000f, 132, 115, 72],
  [0x0115000f, 132, 115, 72],
  [0x0116000f, 132, 115, 72],
  [0x01160010, 132, 119, 72],
];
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
const parse = (b) => SRP.parse(Uint8Array.from(b).buffer);
function event(stage, values = [stage === 11 ? 16 : stage && stage <= 10 ? 7 : 0]) {
  const prefix = Buffer.alloc(17);
  prefix.writeUInt16LE(stage ? 8 : 22);
  prefix.writeUInt32LE(2205, 6);
  const optional =
    stage && stage <= 2
      ? Buffer.alloc(0)
      : stage === 3
        ? Buffer.from([2, 0xaa, 0xbb])
        : Buffer.from([1, 2, 0xaa, 0xbb]);
  const records = values.map((v) =>
    Buffer.concat([
      u32(512),
      u16(stage && stage <= 11 ? 9 : 10),
      stage && stage <= 11 ? Buffer.alloc(0) : Buffer.from([(25 + v) & 255]),
      Buffer.from([24, 1, v]),
    ]),
  );
  return Buffer.concat([prefix, optional, u16(records.length), ...records]);
}
function fixture(stage, marker = 0, repairCount = 0) {
  const [version, headerSize, appearanceSize, extraSize] = layouts[stage];
  const header = Buffer.alloc(headerSize);
  header.write("SSRP");
  header.writeUInt32LE(version, 4);
  if (!stage || stage >= 4) header[32] = marker;
  const nameOffset = stage === 1 ? 28 : stage <= 3 && stage ? 32 : stage <= 10 && stage ? 33 : 34;
  header.write("Player", nameOffset);
  const songOffset =
    stage === 1
      ? 113
      : stage <= 3 && stage
        ? 117
        : stage <= 5 && stage
          ? 118
          : stage <= 10 && stage
            ? 119
            : 120;
  header.writeUInt32LE(123, songOffset);
  header.writeUInt32LE(456, songOffset + 4);
  const appearance = Buffer.from(Array.from({ length: appearanceSize }, (_, i) => i & 255));
  const extra = Buffer.alloc(extraSize);
  extra.writeUInt32LE(12345, stage && stage <= 3 ? 54 : 30);
  const aux =
    stage && stage <= 7
      ? Buffer.concat([
          Buffer.alloc(42),
          Buffer.from("4d546864000000060000000101e04d54726b0000000400ff2f00", "hex"),
        ])
      : Buffer.alloc(0);
  if (aux.length) {
    aux[41] = 1;
    aux[0] = aux.subarray(1).reduce((a, b) => a + b, 0) & 255;
  }
  const first = event(stage),
    second = event(
      stage,
      Array(repairCount || 1).fill(stage === 11 ? 16 : stage && stage <= 10 ? 7 : 0),
    );
  if (repairCount) {
    // Native stage-12 bug: table size includes count bytes absent from physical storage.
    second.writeUInt16LE(10 + repairCount, 23 + 4);
    second[23 + 6] = 255;
  }
  const audio = Buffer.concat([u32(0), u32(512), u32(5), u32(1), Buffer.from([0])]);
  const firstSize = first.length + audio.length,
    secondSize = second.length + repairCount + audio.length;
  const bytes = Buffer.concat([
    header,
    blob(Buffer.from("First")),
    blob(Buffer.from("Second")),
    Buffer.alloc(4),
    u32(1),
    u32(1),
    Buffer.alloc(stage && stage <= 8 ? 24 : 16),
    ...Array.from({ length: 6 }, () => blob(Buffer.alloc(0))),
    stage && stage <= 6 ? Buffer.alloc(0) : Buffer.from([2, 11, 22, 0]),
    appearance,
    appearance,
    extra,
    extra,
    blob(aux),
    blob(aux),
    u16(firstSize),
    u32(firstSize),
    u32(secondSize),
    u16(first.length),
    u16(audio.length),
    u16(0),
    first,
    audio,
    u16(secondSize),
    u16(second.length + repairCount),
    u16(audio.length),
    u16(0),
    second,
    audio,
  ]);
  return { bytes, appearance, first, second, aux };
}

test.each(layouts.map((l, stage) => [stage, l[0].toString(16)]))(
  "native stage %i (0x%s) parses both streams and preserves originals",
  (stage) => {
    const { bytes } = fixture(stage),
      original = Buffer.from(bytes);
    const result = parse(bytes);
    assert.deepEqual(bytes, original);
    assert.deepEqual(result.metadata.names, ["Player", "", ""]);
    assert.deepEqual(result.metadata.songIds, [123, 456]);
    assert.deepEqual(result.metadata.titles, ["First", "Second"]);
    assert.equal(result.metadata.settlement.players[0].total, 12345);
    assert.equal(result.metadata.sourceVersion, layouts[stage][0] & 255);
    assert.equal(result.scores.length, stage && stage <= 7 ? 2 : 0);
    assert.equal(result.streams.length, 2);
    assert.equal(result.audio.length, 2);
    for (const stream of result.streams) {
      assert.equal(stream.records[0].changes[0].value, 0);
      assert.deepEqual(stream.packets[0].optional, stage && stage <= 2 ? [""] : ["aabb"]);
    }
    const download = (name) => Buffer.from(result.downloads.find((d) => d.name === name).bytes);
    assert.deepEqual(download("header.bin"), original.subarray(0, layouts[stage][1]));
    assert.equal(download("appearance-0.bin").length, 120);
    if (stage && stage <= 13)
      assert.deepEqual([...download("appearance-0.bin").subarray(14, 18)], [0, 0, 0, 0]);
    if (stage && stage <= 3)
      assert.deepEqual([...download("appearance-0.bin").subarray(-14)], Array(14).fill(4));
    if (stage >= 4 && stage <= 8) {
      const a = download("appearance-0.bin");
      assert.deepEqual([...a.subarray(12, 18)], [1, 0, 0, 0, 0, 0]);
      assert.deepEqual([...a.subarray(58, 66)], [0, 0, 0, 0, 95, 96, 97, 98]);
    }
    assert.throws(() => parse(bytes.subarray(0, -1)), /数据截断/);
  },
);

test.each([1, 2, 3, 4, 5, 6, 7])("stage %i plain MIDI checksum rejects corruption", (stage) => {
  const { bytes, aux } = fixture(stage);
  bytes[bytes.indexOf(aux)] ^= 1;
  assert.throws(() => parse(bytes), /辅助块校验失败/);
});

test("legacy record lengths and version boundaries reject corruption", () => {
  const { bytes, first } = fixture(6);
  const brokenEvent = Buffer.from(bytes);
  brokenEvent.writeUInt16LE(5, brokenEvent.indexOf(first) + 27);
  assert.throws(() => parse(brokenEvent), /事件记录长度无效/);
  const unsupported = Buffer.from(bytes);
  unsupported[4] = 7;
  assert.throws(() => parse(unsupported), /不支持的 SSRP 版本/);
  assert.throws(() => SRP.eventPacket(first, []), /不支持的 SRP 事件类型/);
});

test.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])(
  "stage %i animation ID boundaries match the native conversion",
  (stage) => {
    const values = [0, 6, 7, 12, 13, 14, 15, 18, 19, 28, 29, 53, 54, 63, 64, 255];
    const result = SRP.eventPacket(event(stage, values), Array(42).fill(0), stage);
    assert.deepEqual(
      result.records.map((r) => r.changes[0].value),
      [64, 70, 0, 5, 255, 255, 32, 35, 16, 25, 255, 255, 48, 57, 255, 255],
    );
  },
);

test("stage 11 animation table follows source marker, including older converted sources", () => {
  const values = [8, 9, 15, 16, 21, 22, 24, 27, 28, 37, 38, 63, 72, 73];
  const packet = SRP.eventPacket(event(11, values), Array(42).fill(0), 11);
  assert.deepEqual(
    packet.records.map((r) => r.changes[0].value),
    [255, 64, 70, 0, 5, 255, 32, 35, 16, 25, 255, 48, 57, 255],
  );
  assert.equal(parse(fixture(11, 6).bytes).streams[0].records[0].changes[0].value, 33);
});

test.each([1, 2])(
  "stage 12 native repair consumes physical bytes and drops damaged tail (%i records)",
  (count) => {
    const { bytes } = fixture(12, 11, count),
      original = Buffer.from(bytes);
    const result = parse(bytes);
    assert.deepEqual(bytes, original);
    assert.equal(result.streams[0].records.length, 1);
    assert.equal(result.streams[1].records.length, 1);
    assert.equal(result.streams[1].records[0].checksum, 25);
    assert.equal(result.audio.length, 2);
    assert.ok(result.warnings.some((w) => w.includes(`舍弃 ${count - 1} 条`)));
  },
);

test.each([0, 0x40, 0x4b])("stage 12 marker %i bypasses repair", (marker) => {
  assert.equal(parse(fixture(12, marker).bytes).streams[1].records.length, 1);
});

test("new record checksums and malformed legacy repair remain checked", () => {
  const { bytes, first } = fixture(13);
  bytes[bytes.indexOf(first) + 29] ^= 1;
  assert.throws(() => parse(bytes), /事件记录校验失败/);
  const broken = fixture(12, 11, 1);
  broken.bytes.writeUInt16LE(65535, broken.bytes.indexOf(broken.second) + 21);
  assert.throws(() => parse(broken.bytes), /旧版事件修复长度无效/);
});
