import { SRP } from "./parser.ts";
import { Chart } from "./chart.ts";
import { before, PercentScore } from "./percent-score.ts";
import { SongCategories } from "./song-categories.ts";
export { before, SRP, Chart, PercentScore };
import type { ParserMessage, Replay, ReplayRecord, Score } from "./types.ts";
export type * from "./types.ts";

export function completedPhraseTotals(
  rows: Replay["streams"][number]["records"],
  phrases: { start: number; end: number }[],
  missing: { start: number; end: number }[],
) {
  return phrases
    .map(({ start, end }) => {
      let i = before(rows, end, "time");
      while (i >= 0 && rows[i].time >= end) i--;
      const last = rows[i];
      const unknown =
        !last || last.time < start || missing.some((g) => g.start < end && g.end > last.time);
      return { time: end, value: unknown ? null : last.phraseRatio };
    })
    .sort((a, b) => a.time - b.time);
}

/** Browser transport. The host owns its UI and render loop; time always follows audio. */
export class Player {
  replay: Replay | null = null;
  buffers: AudioBuffer[] = [];
  selected = 0;
  duration = 0;
  playing = false;
  private context: AudioContext | null = null;
  private gains: GainNode[] = [];
  private sources: AudioBufferSourceNode[] = [];
  private worker: Worker | null = null;
  private cancelLoad: (() => void) | null = null;
  private generation = 0;
  private transportGeneration = 0;
  private pendingPlay = false;
  private offset = 0;
  private startedAt = 0;
  get time() {
    return this.playing
      ? Math.min(
          this.duration,
          this.offset + Math.max(0, this.context!.currentTime - this.startedAt) * this.clockScale,
        )
      : this.offset;
  }
  get clockScale() {
    return this.replay?.metadata.clockScale ?? 1;
  }
  get stream() {
    return this.replay?.streams.find((s) => s.index === this.selected);
  }
  get score(): Score | null {
    return this.replay ? SRP.scoreForStream(this.replay, this.selected) : null;
  }
  get state() {
    const rows = this.stream?.records ?? [],
      time = this.time;
    if (this.stream?.missing.some((g) => time >= g.start && time < g.end)) return null;
    const row = rows[before(rows, time, "time")];
    return row
      ? {
          ...row,
          target: Chart.targetAt(this.score, time),
          rapResults: Chart.rapAt(this.score, this.stream, time),
        }
      : null;
  }
  get meterState(): ReplayRecord | null {
    const rows = this.stream?.records ?? [];
    return rows[before(rows, this.time, "time")] ?? null;
  }
  private stopPlayback() {
    this.transportGeneration++;
    this.pendingPlay = false;
    this.offset = this.time;
    this.playing = false;
    for (const source of this.sources) {
      source.stop();
      source.disconnect();
    }
    this.sources = [];
  }
  pause() {
    this.stopPlayback();
    if (this.context?.state === "running") void this.context.suspend?.().catch(() => {});
  }
  warmup() {
    if (this.replay && !this.playing && this.context?.state === "suspended") {
      void this.context.resume?.().catch(() => {});
    }
  }
  async play() {
    if (!this.replay || !this.buffers.length || !this.context || this.playing) return;
    const id = ++this.transportGeneration;
    this.pendingPlay = true;
    if (this.context.state !== "running") await this.context.resume();
    if (id !== this.transportGeneration || !this.replay) return;
    this.pendingPlay = false;
    if (this.offset >= this.duration) this.offset = 0;
    this.startedAt = this.context.currentTime + 0.04;
    const offset = this.offset / this.clockScale;
    let remaining = 0;
    this.replay.audio.forEach((lane, i) => {
      const buffer = this.buffers[i];
      if (lane.stream !== this.selected || offset >= lane.start + buffer.duration) return;
      const source = this.context!.createBufferSource();
      source.buffer = buffer;
      source.connect(this.gains[i]);
      remaining++;
      source.onended = () => {
        if (id !== this.transportGeneration || --remaining > 0) return;
        if (this.time >= this.duration - 0.05) {
          this.offset = this.duration;
          this.playing = false;
          this.sources = [];
        }
      };
      source.start(
        this.startedAt + Math.max(0, lane.start - offset),
        Math.max(0, offset - lane.start),
      );
      this.sources.push(source);
    });
    this.playing = true;
  }
  async seek(time: number) {
    if (!Number.isFinite(time)) throw new Error("无效播放时间");
    const resume = this.playing || this.pendingPlay;
    if (resume) this.stopPlayback();
    else this.pause();
    this.offset = Math.max(0, Math.min(this.duration, time));
    if (resume) await this.play();
  }
  select(index: number) {
    if (!this.replay?.streams.some((s) => s.index === index)) throw new Error("无效事件流");
    this.pause();
    this.selected = index;
    this.replay.audio.forEach((lane, i) => {
      if (lane.stream === index) this.setVolume(i, 0.7);
    });
    this.offset = 0;
    this.duration = Math.max(
      0,
      ...this.replay.audio.map((a, i) =>
        a.stream === index ? (a.start + this.buffers[i].duration) * this.clockScale : 0,
      ),
      this.stream?.records.at(-1)?.time ?? 0,
    );
  }
  setVolume(index: number, value: number) {
    if (!this.gains[index] || !Number.isFinite(value) || value < 0 || value > 1)
      throw new Error("无效音轨或音量");
    this.gains[index].gain.setValueAtTime(value, this.context!.currentTime);
  }
  async load(file: File, progress: (message: string) => void = () => {}) {
    const id = ++this.generation;
    this.cancelLoad?.();
    this.pause();
    this.replay = null;
    this.offset = 0;
    this.duration = 0;
    this.buffers = [];
    this.gains.forEach((g) => g.disconnect());
    this.gains = [];
    const stale = () => {
      if (id !== this.generation) throw new DOMException("加载已取消", "AbortError");
    };
    if (file.size > 64 * 1024 * 1024) throw new Error("单文件限制 64 MiB。");
    if (!this.context) this.context = new AudioContext();
    progress(`读取 ${file.name}…`);
    const raw = await file.arrayBuffer();
    stale();
    const result = await new Promise<Replay>((resolve, reject) => {
      const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      this.worker = worker;
      this.cancelLoad = () => {
        worker.terminate();
        reject(new DOMException("加载已取消", "AbortError"));
      };
      worker.onmessage = ({ data }: MessageEvent<ParserMessage>) => {
        if (data.type === "progress") progress(data.message);
        else if (data.type === "error") reject(new Error(data.message));
        else resolve(data.result);
      };
      worker.onerror = () => reject(new Error("解析 Worker 无法运行，请通过 HTTP 打开。"));
      worker.postMessage(raw, [raw]);
    }).finally(() => {
      if (id === this.generation) {
        this.worker?.terminate();
        this.worker = null;
        this.cancelLoad = null;
      }
    });
    stale();
    progress(`正在解码 ${result.audio.length} 路音频…`);
    if (!result.audio.length) throw new Error("录像没有可播放的音频包。");
    const decoded: AudioBuffer[] = [];
    for (const lane of result.audio) {
      let buffer: AudioBuffer;
      try {
        buffer = await this.context.decodeAudioData(lane.ogg.slice().buffer);
      } catch {
        stale();
        throw new Error(`浏览器无法解码 ${lane.name}，请使用新版 Chromium / Firefox。`);
      }
      stale();
      if (
        buffer.numberOfChannels !== lane.channels ||
        Math.abs(buffer.duration - lane.samples / 22050) > 0.05
      )
        throw new Error(`${lane.name} 解码长度或声道数不匹配，停止同步播放。`);
      if (lane.gaps || lane.shortBlocks) {
        let pcmSource = buffer;
        if (this.context.sampleRate !== 22050) {
          pcmSource = await new OfflineAudioContext(lane.channels, 1, 22050).decodeAudioData(
            lane.ogg.slice().buffer,
          );
          stale();
        }
        const channels = SRP.alignPCM(
          Array.from({ length: lane.channels }, (_, c) => pcmSource.getChannelData(c)),
          lane,
        );
        buffer = this.context.createBuffer(lane.channels, lane.timelineSamples, 22050);
        channels.forEach((data: Float32Array<ArrayBuffer>, c: number) =>
          buffer.copyToChannel(data, c),
        );
      }
      decoded.push(buffer);
    }
    for (const score of result.scores)
      score.songCategory = SongCategories[result.metadata.songIds[score.stream]] ?? null;
    for (const stream of result.streams) stream.records = Chart.prepareEnergy(stream.records);
    this.replay = result;
    this.buffers = decoded;
    this.gains = decoded.map(() => {
      const g = this.context!.createGain();
      g.gain.value = 0.7;
      g.connect(this.context!.destination);
      return g;
    });
    if (result.streams.length) this.select(result.streams[0].index);
    return result;
  }
  async dispose() {
    this.generation++;
    this.cancelLoad?.();
    this.cancelLoad = null;
    this.worker = null;
    this.pause();
    this.gains.forEach((g) => g.disconnect());
    this.gains = [];
    this.buffers = [];
    this.replay = null;
    const context = this.context;
    this.context = null;
    await context?.close();
  }
}

export function wav(buffer: AudioBuffer): ArrayBuffer {
  const channels = buffer.numberOfChannels,
    length = buffer.length;
  const bytes = new ArrayBuffer(44 + length * channels * 2),
    v = new DataView(bytes);
  const ascii = (p: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i));
  };
  ascii(0, "RIFF");
  v.setUint32(4, bytes.byteLength - 8, true);
  ascii(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, buffer.sampleRate, true);
  v.setUint32(28, buffer.sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  ascii(36, "data");
  v.setUint32(40, bytes.byteLength - 44, true);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let p = 44;
  for (let i = 0; i < length; i++)
    for (let c = 0; c < channels; c++) {
      const n = Math.max(-1, Math.min(1, data[c][i]));
      v.setInt16(p, n < 0 ? n * 32768 : n * 32767, true);
      p += 2;
    }
  return bytes;
}
