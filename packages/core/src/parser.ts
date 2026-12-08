import { SRP_HEADERS } from "./codec-headers.ts";
import type {
  AudioBlock,
  AudioLane,
  Bytes,
  EventChange,
  EventPacket,
  EventState,
  MidiEvent,
  MidiScore,
  Note,
  Replay,
  ReplayRecord,
  Score,
  Settlement,
  Stream,
} from "./types.ts";
// Shared by the worker and the Node self-check; no DOM or network access.
const rate = 22050,
  gbk = new TextDecoder("gbk");
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
const text = (bytes: Bytes) => gbk.decode(bytes).replace(/\0.*$/s, "");
const hex = (bytes: Bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
class Reader {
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

function xorDecode(raw: Bytes, key: number) {
  const b = raw.slice();
  if (b.length >= 2) {
    for (let i = 0; i < b.length; i++) b[i] ^= (key >>> (i & 1 ? 12 : 4)) & 255;
    for (let i = 1; i < b.length; i++) b[i] ^= b[i - 1];
  }
  return b;
}

const sizes = [
  2, 1, 1, 2, 4, 1, 1, 4, 1, 1, 1, 1, 1, 2, 1, 2, 1, 1, 8, 8, 8, 8, 8, 1, 1, 1, 1, 1, 2, 1, 2, 2, 1,
  1, 2, 1, 1, 1, 2, 2, 5, 3,
];
const defaults = sizes.map(() => 0) as EventState;
Object.assign(defaults, {
  3: 65535,
  9: 2,
  12: 7,
  13: 65535,
  14: 255,
  15: 65535,
  24: 255,
  25: 6,
  27: 255,
  30: 65535,
  31: 65535,
  34: 65535,
  35: 255,
  38: 65535,
  41: 0x77ffff,
});
for (let i = 18; i <= 22; i++) defaults[i] = [0, 0];

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let crc = i << 24;
  for (let j = 0; j < 8; j++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
  return crc >>> 0;
});

function join(parts: Bytes[]) {
  const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    result.set(p, offset);
    offset += p.length;
  }
  return result;
}
function wrap(packets: Bytes[], channel: number) {
  const headers = SRP_HEADERS[channel === 1 ? "mono" : "stereo"].map((s) =>
    Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
  );
  // The recovered client setup uses equal 1024-sample blocks: each overlap emits 512 samples.
  const all = headers.concat(packets);
  return join(
    all.map((p, i) =>
      SRP.oggPage(
        p,
        i,
        i === 0 ? 2 : i === all.length - 1 ? 4 : 0,
        i < 3 ? 0 : Math.max(0, i - 3) * 512,
      ),
    ),
  );
}

function duetSettlement(raw: Bytes) {
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength),
    coefficient = v.getFloat32(26, true);
  // 0x46CCB0 -> 0x5E7E40: both judgement rows and shared results come from block 0.
  return {
    basic: v.getUint32(0, true),
    item: v.getUint32(4, true),
    combo: v.getUint32(12, true),
    judge: v.getUint16(24, true),
    coefficient: Number.isFinite(coefficient) ? coefficient : null,
    total: v.getUint32(30, true),
    completion: raw[62],
    rapport: raw[68],
    miniCompletion: raw[69],
    hearts: raw[70],
    bolts: raw[71],
    judgements: [18, 63].map((offset) => ({
      miss: raw[offset],
      poor: raw[offset + 1],
      good: raw[offset + 2],
      great: raw[offset + 3],
      perfect: raw[offset + 4],
    })),
  };
}

export class SRP {
  static readonly rate = rate;
  static readonly defaults = defaults;
  static firstMT(seed: number) {
    const s = new Uint32Array(624);
    s[0] = seed;
    for (let i = 1; i < 624; i++) s[i] = Math.imul(1812433253, s[i - 1] ^ (s[i - 1] >>> 30)) + i;
    let v =
      s[397] ^ (s[1] & 1 ? 0x9908b0df : 0) ^ (((s[0] & 0x80000000) | (s[1] & 0x7fffffff)) >>> 1);
    v ^= v >>> 11;
    v ^= (v << 7) & 0x9d2c5680;
    v ^= (v << 15) & 0xefc60000;
    return (v ^ (v >>> 18)) >>> 0;
  }

  static decodeAux(raw: Bytes, seed: number, plain = false) {
    const b = raw.slice(),
      key = SRP.firstMT(seed);
    const width = b.length >= 25700 ? 256 : b.length >= 12900 ? 128 : b.length >= 6500 ? 64 : 32;
    const count = Math.min(100, Math.floor(b.length / (width + 1))),
      shift = { 256: 0, 128: 1, 64: 2, 32: 3 }[width];
    for (let i = 0; !plain && i < count; i++) {
      const j = count + i * width + (((key >>> ((i & 3) * 8)) & 255) >>> shift);
      check(j < b.length, "辅助块交换位置越界");
      [b[i], b[j]] = [b[j], b[i]];
    }
    const decoded = plain ? b : xorDecode(b, key);
    check(
      decoded.length > 0 && decoded[0] === (decoded.subarray(1).reduce((a, v) => a + v, 0) & 255),
      "辅助块校验失败",
    );
    return decoded;
  }

  static midi(bytes: Bytes): MidiScore {
    const r = new Reader(bytes);
    check(text(r.take(4)) === "MThd" && r.u32(true) === 6, "无效的 MIDI 文件头");
    const format = r.u16(true),
      count = r.u16(true),
      division = r.u16(true);
    check(format <= 1 && division > 0 && !(division & 0x8000), "暂不支持此 MIDI 时间格式");
    const tracks: MidiScore["tracks"] = [],
      events: MidiEvent[] = [];
    for (let track = 0; track < count; track++) {
      check(text(r.take(4)) === "MTrk", "缺少 MIDI 轨道头");
      const t = new Reader(r.take(r.u32(true)));
      let tick = 0,
        running = 0;
      const info = { index: track, name: "未命名", events: 0, notes: 0, lyrics: 0, tempos: 0 };
      tracks.push(info);
      const vlq = () => {
        let v = 0;
        for (let n = 0; n < 4; n++) {
          const b = t.u8();
          v = v * 128 + (b & 127);
          if (!(b & 128)) return v;
        }
        throw new Error("无效 MIDI 变长整数");
      };
      while (t.pos < t.bytes.length) {
        tick += vlq();
        let status = t.u8();
        if (status < 128) {
          t.pos--;
          check(running !== 0, "MIDI running status 缺失");
          status = running;
        } else if (status < 240) running = status;
        let kind: number | null = null,
          payload;
        if (status === 255) {
          kind = t.u8();
          payload = t.take(vlq());
        } else if (status === 240 || status === 247) {
          running = 0;
          payload = t.take(vlq());
        } else {
          check(status >= 128 && status < 240, "不支持的 MIDI 状态");
          payload = t.take([12, 13].includes(status >> 4) ? 1 : 2);
          check(
            payload.every((b) => b < 128),
            "无效 MIDI 通道数据",
          );
        }
        const e: MidiEvent = {
          track,
          tick,
          status,
          kind,
          data: Array.from(payload),
          text: kind !== null && kind >= 1 && kind <= 9 ? text(payload) : "",
          time: 0,
        };
        if (kind === 3) info.name = e.text;
        if (kind === 81) {
          check(payload.length === 3, "无效 MIDI 速度");
          info.tempos++;
        }
        if (kind === 5) info.lyrics++;
        events.push(e);
        info.events++;
      }
    }
    r.eof();
    let tempo = 500000,
      lastTick = 0,
      seconds = 0;
    for (const e of [...events].sort((a, b) => a.tick - b.tick || a.track - b.track)) {
      seconds += ((e.tick - lastTick) * tempo) / division / 1e6;
      lastTick = e.tick;
      e.time = seconds;
      if (e.kind === 81) {
        tempo = e.data[0] * 65536 + e.data[1] * 256 + e.data[2];
        check(tempo > 0, "无效 MIDI 速度");
      }
    }
    const notes: Note[] = [],
      lyrics: MidiScore["lyrics"] = [];
    for (const track of tracks) {
      const active = new Map<number, MidiEvent>();
      let line = "",
        start = 0,
        tokenCount = 0,
        previousJoin = false,
        previousSingleByte = false;
      for (const e of events.filter((e) => e.track === track.index)) {
        const type = e.status >> 4,
          key = (e.status & 15) * 128 + e.data[0];
        if (e.status < 240 && type === 9 && e.data[1]) {
          check(!active.has(key), "MIDI 同音重叠暂不支持");
          active.set(key, e);
        } else if (e.status < 240 && (type === 8 || type === 9)) {
          const on = active.get(key);
          check(on, "MIDI note-off 没有 note-on");
          notes.push({
            track: track.index,
            pitch: on.data[0],
            velocity: on.data[1],
            start: on.time,
            end: e.time,
          });
          active.delete(key);
          track.notes++;
        }
        if (e.kind === 5) {
          // Sentence tags start a new line even when the MIDI has no CR/LF.
          if (/<sentence(?:@[^>]*)?>/i.test(e.text)) {
            if (line.trim()) lyrics.push({ time: start, text: line.trim(), track: track.index });
            line = "";
            tokenCount = 0;
          }
          const clean = e.text
            .replace(/ +$/, "")
            .replace(/~$/, "-")
            .replace(/<[^>]*>/g, "");
          const token = clean.replace(/[\r\n]/g, "");
          if (token) {
            const joinsNext = token.endsWith("-"),
              word = joinsNext ? token.slice(0, -1) : token;
            if (!tokenCount) start = e.time;
            // 0x55B360: join marked syllables; otherwise space only between single-byte edges.
            if (
              tokenCount &&
              !previousJoin &&
              previousSingleByte &&
              (!word || word.charCodeAt(0) < 128)
            )
              line += " ";
            line += word;
            tokenCount++;
            previousJoin = joinsNext;
            previousSingleByte = !!word && word.charCodeAt(word.length - 1) < 128;
          }
          if (/[\r\n]/.test(clean)) {
            if (line.trim()) lyrics.push({ time: start, text: line.trim(), track: track.index });
            line = "";
            tokenCount = 0;
          }
        }
      }
      check(!active.size, "MIDI 存在未结束音符");
      if (line.trim()) lyrics.push({ time: start, text: line.trim(), track: track.index });
    }
    notes.sort((a, b) => a.start - b.start);
    lyrics.sort((a, b) => a.time - b.time);
    return { format, division, tracks, notes, lyrics, events };
  }

  static eventPacket(bytes: Bytes, state: EventState, legacy2009 = false): EventPacket {
    const r = new Reader(bytes);
    check(r.u16() === (legacy2009 ? 13 : 22), "不支持的 SRP 事件类型");
    const clock = r.u32(),
      duration = r.u32(),
      sequence = r.u16(),
      transport = hex(r.take(5)),
      slots = r.u8();
    check(slots <= 3, "事件扩展槽数量无效");
    const optional = [];
    for (let i = 0; i < slots; i++) optional.push(hex(r.take(r.u8())));
    const count = r.u16(),
      records: ReplayRecord[] = [];
    for (let i = 0; i < count; i++) {
      const start = r.pos,
        clock = r.u32(),
        size = r.u16(),
        checksum = legacy2009 ? 0 : r.u8(),
        headerSize = legacy2009 ? 6 : 7;
      check(size >= headerSize, "事件记录长度无效");
      const tlv = r.take(size - headerSize);
      // 0x49FB30's empty-record branch leaves the checksum byte uninitialized.
      check(
        legacy2009 || !tlv.length || (tlv.reduce((a, b) => a + b, 0) & 255) === checksum,
        "事件记录校验失败",
      );
      const t = new Reader(tlv),
        changes = [];
      while (t.pos < tlv.length) {
        const field = t.u8(),
          length = t.u8();
        check(
          field < sizes.length && (length === 0 || length === sizes[field]),
          "事件字段长度无效",
        );
        const raw = t.take(length);
        let value = defaults[field];
        if (length) {
          if (field >= 18 && field <= 22) {
            const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
            value = [v.getFloat32(0, true), v.getFloat32(4, true)];
          } else value = raw.reduce((sum, b, i) => sum + b * 256 ** i, 0);
        }
        // Client 0x44E420, pre-stage-11 branch: old animation IDs become current IDs.
        if (legacy2009 && field === 24 && length === 1) {
          const old = raw[0];
          value =
            old <= 6
              ? old + 64
              : old <= 12
                ? old - 7
                : old >= 15 && old <= 18
                  ? old + 17
                  : old >= 19 && old <= 28
                    ? old - 3
                    : old >= 54 && old <= 63
                      ? old - 6
                      : 255;
        }
        state[field] = value;
        changes.push({ field, reset: length === 0, value } as EventChange);
      }
      records.push({
        clock,
        time: clock / rate,
        offset: start,
        checksum,
        changes,
        pitch: state[0] / 256,
        duetPitch: (Math.floor(state[40] / 256) % 65536) / 256,
        duetLevel: (state[40] % 256) / 255,
        duetFlag: Math.floor(state[40] / 16777216) % 256,
        duetGrade: Math.floor(state[40] / 4294967296),
        duetStars: state[39],
        target: state[23],
        score: state[17],
        category: state[9],
        phraseRatio: state[1] / 255,
        phraseScore: state[7],
        combo: state[5],
        phrase: state[3],
        energy: state[6],
      });
    }
    r.eof();
    return { clock, duration, sequence, transport, optional, records };
  }

  static oggPage(packet: Bytes, index: number, flags: number, granule: number) {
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

  static normalize2009(bytes: Bytes) {
    const r = new Reader(bytes);
    check(["5353525006000d01", "5353525009000d01"].includes(hex(r.take(8))), "不支持的旧版 SRP");
    const stage7 = bytes[4] === 9;
    r.take(stage7 ? 123 : 119);
    // Client stages 6–14, collapsed: only structural fields need a parsing image.
    const parts = [
      bytes.subarray(0, 33),
      new Uint8Array(1),
      bytes.subarray(33, stage7 ? 131 : 127),
      stage7 ? new Uint8Array(0) : Uint8Array.of(255, 255, 0, 0),
    ];
    const start = r.pos;
    for (let i = 0; i < 2; i++) r.blob();
    r.take(28);
    parts.push(bytes.subarray(start, r.pos));
    r.take(8); // retired counts 6 and 7
    const credits = r.pos;
    for (let i = 0; i < 6; i++) r.blob();
    if (stage7) for (let i = 0; i < 2; i++) r.take(r.u8());
    parts.push(bytes.subarray(credits, r.pos));
    if (!stage7) parts.push(new Uint8Array(2));
    for (let i = 0; i < 2; i++) {
      const a = r.take(161);
      parts.push(
        new Uint8Array(1),
        a.subarray(0, 11),
        Uint8Array.of(1, 0),
        new Uint8Array(4),
        a.subarray(11, 35),
        a.subarray(47, 63),
        new Uint8Array(4),
        a.subarray(95, 99),
        a.subarray(107),
      );
    }
    for (let i = 0; i < 2; i++) parts.push(r.take(62), new Uint8Array(10));
    // Auxiliary blocks and streams keep their original encoding and offsets within each packet.
    parts.push(bytes.subarray(r.pos));
    const result = join(parts);
    result.set([17, 0, 22, 1], 4);
    if (!result[32]) result[32] = stage7 ? 7 : 6;
    return result;
  }

  static normalizeLegacy(bytes: Bytes) {
    const r = new Reader(bytes);
    check(hex(r.take(8)) === "5353525010001601", "不支持的旧版 SRP");
    r.take(124);
    for (let i = 0; i < 2; i++) r.blob();
    r.take(28); // flags and six counts
    for (let i = 0; i < 6; i++) r.blob();
    for (let i = 0; i < 2; i++) r.take(r.u8());
    const appearance = r.pos;
    r.take(238 + 144);
    // Client 0x455250: prepend zero to each 119-byte appearance; all payloads stay intact.
    const result = join([
      bytes.subarray(0, appearance),
      new Uint8Array(1),
      bytes.subarray(appearance, appearance + 119),
      new Uint8Array(1),
      bytes.subarray(appearance + 119),
    ]);
    result[4] = 17;
    if (!result[32]) result[32] = 14;
    // Memory-only parsing image, not a serialized SRP: retain source checksum, do not export as a converted file.
    return result;
  }

  static settlement(raw: Bytes, slot: number) {
    check(raw.length === 72, "结算块长度无效");
    const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength),
      coefficient = v.getFloat32(26, true);
    return {
      slot,
      raw: hex(raw),
      basic: v.getUint32(0, true),
      item: v.getUint32(4, true),
      combo: v.getUint32(8, true),
      miss: raw[18],
      poor: raw[19],
      good: raw[20],
      great: raw[21],
      perfect: raw[22],
      rank: ["E", "D", "C", "B", "A", "S"][raw[23]] ?? null,
      judge: v.getUint16(24, true),
      coefficient: Number.isFinite(coefficient) ? coefficient : null,
      total: v.getUint32(30, true),
      completion: raw[62],
    };
  }

  static parse(buffer: ArrayBuffer, progress: (message: string) => void = () => {}): Replay {
    const original = new Uint8Array(buffer),
      signature = hex(new Reader(original).take(8));
    check(
      ["5353525011001601", "5353525010001601", "5353525006000d01", "5353525009000d01"].includes(
        signature,
      ),
      "仅支持 SSRP 0x010D0006 / 0x010D0009 / 0x01160010 / 0x01160011",
    );
    const legacy2009 = original[4] === 6 || original[4] === 9,
      legacy = original[4] === 16;
    if (legacy) progress("正在内存中适配旧版 SSRP 0x10 → 0x11");
    if (legacy2009) progress(`正在内存中适配旧版 SSRP 0x010D000${original[4]}`);
    const bytes = legacy2009
        ? SRP.normalize2009(original)
        : legacy
          ? SRP.normalizeLegacy(original)
          : original,
      r = new Reader(bytes),
      warnings = [],
      downloads: Replay["downloads"] = [];
    if (legacy) warnings.push("旧版 0x10 已适配为 0x11");
    if (legacy2009)
      warnings.push(`旧版 0x010D000${original[4]} 已适配；原格式事件记录没有校验字节。`);
    const section = (name: string, n: number) => {
      const b = r.take(n);
      downloads.push({ name, bytes: b });
      return b;
    };
    const blob = (name: string) => section(name, r.u32());
    const header = section("header.bin", 132),
      hv = new DataView(header.buffer, header.byteOffset, header.byteLength);
    // 0x4A58B0: nonstandard modes use this byte as a marker, not a clock speed.
    const clockSpeed = hv.getInt8(59),
      clockScale = header[58] >> 1 ? 1 : 1000 / (1000 + clockSpeed);
    const names = [34, 72, 96].map((p) => text(header.subarray(p, p + 24))),
      songIds = [hv.getUint32(120, true), hv.getUint32(124, true)];
    const titles = [0, 1].map((i) => text(blob(`title-${i}.gbk`)));
    section("flags.bin", 4);
    const counts = Array.from({ length: 6 }, () => r.u32());
    const credits = Array.from({ length: 6 }, (_, i) => text(blob(`credit-${i}.gbk`)));
    for (let i = 0; i < 2; i++)
      downloads.push({
        name: `short-${i}.bin`,
        bytes: xorDecode(section(`short-encoded-${i}.bin`, r.u8()), 17629191),
      });
    for (let i = 0; i < 2; i++) section(`appearance-${i}.bin`, 120);
    const mode = header[58] >> 1,
      extras = Array.from({ length: 2 }, (_, i) => section(`player-extra-${i}.bin`, 72));
    const settlementData: Settlement = {
      supported: mode === 0 || mode === 1 || mode === 3,
      kind: mode === 1 ? "relay" : mode === 3 ? "duet" : "normal",
      players: mode === 0 ? extras.map((raw, i) => SRP.settlement(raw, i)) : [],
      group:
        mode === 1
          ? { ...duetSettlement(extras[0]), rank: extras[0][23] }
          : mode === 3
            ? duetSettlement(extras[0])
            : null,
    };
    const scores: Score[] = [],
      partitions = [];
    for (let i = 0; i < 2; i++) {
      const raw = blob(`auxiliary-${i}.bin`);
      if (!raw.length) continue;
      let decoded;
      try {
        decoded = SRP.decodeAux(raw, songIds[i], legacy2009);
      } catch (error) {
        if (legacy2009 || !(error instanceof Error) || error.message !== "辅助块校验失败")
          throw error;
        // Native 0x415EF0 also saves with song ID + 1 when its mode byte is not 0xFF.
        decoded = SRP.decodeAux(raw, (songIds[i] + 1) >>> 0);
        check(
          (decoded.length > 46 &&
            decoded[41] === 1 &&
            hex(decoded.subarray(42, 46)) === "4d546864") ||
            (decoded.length > 5 && decoded[1] === 1 && decoded[2] === 7),
          "辅助块备用种子结构无效",
        );
        warnings.push(`辅助块 ${i + 1} 使用客户端歌曲 ID+1 保存分支，已校验解码。`);
      }
      downloads.push({ name: `auxiliary-decoded-${i}.bin`, bytes: decoded });
      if (decoded.length > 42 && decoded[41] === 1) {
        const mid = decoded.slice(42);
        scores.push({ stream: i, ...SRP.midi(mid) });
        downloads.push({ name: `score-${i}.mid`, bytes: mid });
      } else if (decoded.length > 5 && decoded[1] === 1 && decoded[2] === 7) {
        const roles = [];
        for (const b of decoded.subarray(5))
          for (let j = 0; j < (b & 31); j++) roles.push((b >> 5) & 3);
        if (decoded[4] === header[59] && roles.length && roles.every(Boolean))
          partitions.push({ stream: i, roles });
        else warnings.push(`辅助块 ${i + 1} 的对唱分句表无效，已保留原始数据。`);
      } else warnings.push(`辅助块 ${i + 1} 不是已识别的 MIDI，已保留原始数据。`);
    }
    for (const p of partitions) {
      const score = scores.find(
        (s) => songIds[p.stream] && songIds[s.stream] === songIds[p.stream],
      );
      if (score && score.lyrics.length === p.roles.length) score.duetRoles = p.roles;
      else warnings.push("对唱分句表与歌词不匹配，未猜测声部分配。");
    }
    const table = (count: number) => {
      check(count <= (bytes.length - r.pos) / 2, "帧数量越界");
      return Array.from({ length: count }, () => r.u16());
    };
    let totals = table(counts[0]);
    const streamSizes = [r.u32(), r.u32()],
      streams: Stream[] = [],
      audio: AudioLane[] = [];
    for (let s = 0; s < 2; s++) {
      const count = counts[s];
      if (s && (!count || !streamSizes[s])) break;
      if (s) totals = table(count);
      const lengths = [table(count), table(count), table(count)],
        start = r.pos,
        packets: Stream["packets"] = [],
        state = defaults.slice() as EventState;
      const lanes = [0, 1].map(
        (): {
          packets: Bytes[];
          raw: Bytes[];
          start: number | null;
          end: number;
          gaps: number;
          blocks: AudioBlock[];
        } => ({
          packets: [],
          raw: [],
          start: null,
          end: 0,
          gaps: 0,
          blocks: [],
        }),
      );
      for (let f = 0; f < count; f++) {
        if (!totals[f]) continue;
        for (let c = 0; c < 3; c++) {
          const offset = r.pos,
            raw = r.take(lengths[c][f]);
          if (!raw.length) continue;
          if (!c) {
            const packet = SRP.eventPacket(raw, state, legacy2009);
            packets.push({ ...packet, offset, frame: f });
          } else {
            const a = new Reader(raw),
              position = a.u32(),
              samples = a.u32(),
              encoded = a.u32(),
              lane = lanes[c - 1];
            check(encoded === raw.length - 12, "音频包长度不匹配");
            if (lane.start === null) lane.start = position;
            else {
              check(position >= lane.end, "音频时间戳重叠或倒退");
              if (position !== lane.end) lane.gaps++;
            }
            check(samples > 0 && position + samples <= 22050 * 3600, "音频时间轴超出一小时限制");
            const sourceStart = Math.max(0, lane.packets.length - 1) * 512;
            lane.end = position + samples;
            lane.raw.push(raw.subarray(12));
            while (a.pos < raw.length) {
              const p = a.take(a.u32());
              check(p.length > 0 && !(p[0] & 1), "无效的 Vorbis 音频包");
              lane.packets.push(p);
            }
            lane.blocks.push({
              position,
              samples,
              sourceStart,
              decodedSamples: Math.max(0, lane.packets.length - 1) * 512 - sourceStart,
            });
          }
        }
        if (f % 200 === 0) progress(`正在解析数据流 ${s + 1}：${f} / ${count} 帧`);
      }
      check(r.pos - start === streamSizes[s], "回放数据流长度不匹配");
      downloads.push({ name: `stream-${s}.bin`, bytes: bytes.subarray(start, r.pos) });
      const records = packets.flatMap((p) => p.records).sort((a, b) => a.time - b.time);
      const missing = [];
      for (let i = 1; i < packets.length; i++)
        if (packets[i].frame > packets[i - 1].frame + 1) {
          const begin = (packets[i - 1].clock + packets[i - 1].duration) / rate,
            end = packets[i].clock / rate;
          if (end > begin) missing.push({ start: begin, end });
        }
      streams.push({ index: s, frames: count, packets, records, missing });
      for (let c = 0; c < 2; c++) {
        const lane = lanes[c];
        if (!lane.packets.length) continue;
        // The first Vorbis packet primes overlap and contributes no PCM (512 samples).
        const shortBlocks = lane.blocks.filter(
          (b, i) => b.samples > b.decodedSamples + (i === 0 ? 512 : 0),
        ).length;
        if (lane.gaps || shortBlocks)
          warnings.push(
            `回放 ${s + 1} 音频 ${c + 1}：${lane.gaps} 处缺包、${shortBlocks} 处块内缺失`,
          );
        const ogg = wrap(lane.packets, c + 1),
          name = `audio-${s}-${c}.ogg`;
        downloads.push({ name, bytes: ogg });
        downloads.push({ name: `audio-${s}-${c}.packets`, bytes: join(lane.raw) });
        audio.push({
          name,
          stream: s,
          lane: c,
          channels: c + 1,
          start: lane.start! / rate,
          gaps: lane.gaps,
          shortBlocks,
          blocks: lane.blocks,
          timelineSamples: lane.end - lane.start!,
          samples: (lane.packets.length - 1) * 512,
          packetCount: lane.packets.length,
          declaredEnd: lane.end,
          ogg,
        });
      }
    }
    r.eof();
    if (legacy || legacy2009)
      downloads.find((d) => d.name === "header.bin")!.bytes = original.subarray(
        0,
        legacy2009 ? (original[4] === 6 ? 127 : 131) : 132,
      );
    return {
      metadata: {
        version: 17,
        sourceVersion: original[4],
        size: original.length,
        normalizedSize: bytes.length,
        names,
        songIds,
        titles,
        credits,
        counts,
        rate,
        clockSpeed,
        clockScale,
        settlement: settlementData,
      },
      scores,
      streams,
      audio,
      downloads,
      warnings,
    };
  }

  static scoreForStream(replay: Replay, index: number): Score | null {
    const direct = replay.scores.find((s) => s.stream === index);
    if (direct) return direct;
    const songId = replay.metadata.songIds[index];
    const shared = replay.scores.filter(
      (s) => songId && replay.metadata.songIds[s.stream] === songId,
    );
    return shared.length === 1 ? shared[0] : null;
  }

  // Match the client's zeroed destination + per-packet placement; retain decoder overlap across missing packets.
  static alignPCM(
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
}
