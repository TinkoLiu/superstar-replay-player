import { SRP_HEADERS } from "./codec-headers.ts";
import { check, join, rate } from "./binary.ts";
import type { AudioLane, Bytes } from "./types.ts";

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let crc = i << 24;
  for (let j = 0; j < 8; j++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
  return crc >>> 0;
});

export function oggPage(packet: Bytes, index: number, flags: number, granule: number) {
  const n = Math.floor(packet.length / 255) + 1;
  check(n <= 255, "Vorbis 包过大");
  const b = new Uint8Array(27 + n + packet.length),
    v = new DataView(b.buffer);
  b.set([79, 103, 103, 83, 0, flags]);
  v.setUint32(6, granule >>> 0, true);
  v.setUint32(10, Math.floor(granule / 4294967296), true);
  v.setUint32(14, 1, true);
  v.setUint32(18, index, true);
  b[26] = n;
  b.fill(255, 27, 27 + n - 1);
  b[26 + n] = packet.length % 255;
  b.set(packet, 27 + n);
  let crc = 0;
  for (const byte of b) crc = ((crc << 8) ^ crcTable[((crc >>> 24) ^ byte) & 255]) >>> 0;
  v.setUint32(22, crc, true);
  return b;
}

export function wrapOgg(packets: Bytes[], channel: number) {
  const headers = SRP_HEADERS[channel === 1 ? "mono" : "stereo"].map((s) =>
    Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
  );
  // The recovered client setup uses equal 1024-sample blocks: each overlap emits 512 samples.
  const all = headers.concat(packets);
  return join(
    all.map((p, i) =>
      oggPage(
        p,
        i,
        i === 0 ? 2 : i === all.length - 1 ? 4 : 0,
        i < 3 ? 0 : Math.max(0, i - 3) * 512,
      ),
    ),
  );
}

// Match the client's zeroed destination + per-packet placement; retain decoder overlap across missing packets.
export function alignPCM(
  channels: Float32Array<ArrayBuffer>[],
  lane: Pick<AudioLane, "gaps" | "shortBlocks" | "timelineSamples" | "blocks" | "start">,
) {
  if (!lane.gaps && !lane.shortBlocks) return channels;
  check(
    Number.isSafeInteger(lane.timelineSamples) &&
      lane.timelineSamples > 0 &&
      lane.timelineSamples <= rate * 3600,
    "音频时间轴越界",
  );
  const output = channels.map(() => new Float32Array(lane.timelineSamples));
  for (const b of lane.blocks) {
    const dest = b.position - Math.round(lane.start * rate),
      count = Math.min(b.samples, b.decodedSamples);
    check(
      dest >= 0 &&
        dest + b.samples <= lane.timelineSamples &&
        b.sourceStart >= 0 &&
        channels.every((c) => b.sourceStart + count <= c.length),
      "音频映射越界",
    );
    for (let c = 0; c < channels.length; c++)
      output[c].set(channels[c].subarray(b.sourceStart, b.sourceStart + count), dest);
  }
  return output;
}
