import { Reader, check, text } from "./binary.ts";
import type { Bytes, MidiEvent, MidiScore, Note } from "./types.ts";

export function parseMidi(bytes: Bytes): MidiScore {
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
