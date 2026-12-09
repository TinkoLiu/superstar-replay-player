import { Chart, Player, SRP, type Replay } from "@srp/core";
import { exportOggLanesToMp3, triggerDownload } from "./audio-export";
import { createBgm } from "./bgm";

export interface SongItem {
  index: number;
  title: string;
  singer: string;
  noAudio: boolean;
}

export interface LaneItem {
  index: number;
  name: string;
  stream: number;
  lane: number;
  ogg: Uint8Array<ArrayBuffer>;
}

const MODE_LABELS: Record<Replay["metadata"]["settlement"]["kind"], string> = {
  normal: "普通 / PK",
  duet: "情侣对唱",
  relay: "接唱模式",
  survival: "生存模式",
};

export function formatClock(t: number): string {
  const sec = Math.max(0, Math.floor(t));
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}

export function laneDisplayName(name: string, laneNumber: number): string {
  if (laneNumber === 0 || /^a\b/i.test(name)) return "人声";
  if (laneNumber === 1 || /^b\b/i.test(name)) return "伴奏";
  return name;
}

export class PlayerController {
  readonly player = new Player();
  private readonly bgm = createBgm(1);
  private readonly listeners = new Set<() => void>();
  private loadId = 0;

  replay: Replay | null = null;
  revision = 0;
  selected = 0;
  time = 0;
  playing = false;
  loading = false;
  exporting = false;
  exportProgress = 0;
  settlement = false;
  error = "";
  hudError = "";
  bgmError = "";
  filename = "";
  volumes: number[] = [];
  muted: boolean[] = [];
  masterMuted = false;
  bgmPlaying = false;
  private bgmResumeOnStop = false;
  private bgmResumeTimer: number | null = null;

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  get stream() {
    return this.replay?.streams.find((s) => s.index === this.selected);
  }

  get duet(): boolean {
    return Chart.isDuet(this.player.score, this.stream);
  }

  get duration(): number {
    return this.replay ? this.player.duration : 0;
  }

  get recorder(): string {
    return this.replay?.metadata.names[0] || "—";
  }

  get currentTitle(): string {
    return this.replay?.metadata.titles[this.selected] || "未命名曲目";
  }

  get currentPerformer(): string {
    const r = this.replay;
    if (!r) return "";
    if (this.duet) {
      return [r.metadata.names[1], r.metadata.names[2]].filter(Boolean).join(" / ") || "双人对唱";
    }
    return r.metadata.names[this.selected + 1] || "—";
  }

  get modeLabel(): string {
    const r = this.replay;
    if (!r) return "—";
    const kind = r.metadata.settlement?.kind;
    if (kind === "normal" && r.streams.length > 1) return "多人 / PK";
    return MODE_LABELS[kind] ?? "普通";
  }

  get songs(): SongItem[] {
    const r = this.replay;
    if (!r) return [];
    return r.streams.slice(0, 2).map((s) => {
      const isDuet = Chart.isDuet(r.scores ? SRP.scoreForStream(r, s.index) : null, s);
      const singer = isDuet
        ? [r.metadata.names[1], r.metadata.names[2]].filter(Boolean).join(" / ") || "—"
        : r.metadata.names[s.index + 1] || "—";
      const title = r.metadata.titles[s.index] || "未命名";
      const noAudio = !r.audio.some((a) => a.stream === s.index);
      return { index: s.index, title, singer, noAudio };
    });
  }

  get lanes(): LaneItem[] {
    const r = this.replay;
    if (!r) return [];
    return r.audio
      .map((lane, index) => ({ ...lane, index }))
      .filter((l) => l.stream === this.selected);
  }

  get vocalLane(): LaneItem | undefined {
    return this.lanes.find((l) => l.lane === 0 || /^a\b/i.test(l.name));
  }

  get accompanimentLane(): LaneItem | undefined {
    return this.lanes.find((l) => l.lane === 1 || /^b\b/i.test(l.name));
  }

  get noteCount(): number {
    return this.player.score?.notes.length ?? 0;
  }

  get recordCount(): number {
    return this.stream?.records.length ?? 0;
  }

  get problem(): string {
    return this.error || this.hudError || this.bgmError || "";
  }

  private sanitizeName(name: string): string {
    return name.replace(/[\\/:*?"<>|]+/g, "_");
  }

  private exportNamePrefix(): string {
    const r = this.replay;
    const srpBase = this.sanitizeName(this.filename.replace(/\.srp$/i, "") || "replay");
    if (r && r.streams.length > 1) {
      const songTitle = this.sanitizeName(r.metadata.titles[this.selected] || "未命名");
      return `${srpBase}_${songTitle}`;
    }
    return srpBase;
  }

  private applyVolumes(): void {
    const r = this.replay;
    if (!r) return;
    r.audio.forEach((_, i) => {
      const gain = this.masterMuted || this.muted[i] ? 0 : (this.volumes[i] ?? 0.7);
      this.player.setVolume(i, gain);
    });
  }

  private async run(action: () => void | Promise<void>): Promise<void> {
    try {
      await action();
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.emit();
    }
  }

  setHudError(msg: string): void {
    if (this.hudError !== msg) {
      this.hudError = msg;
      this.emit();
    }
  }

  dismissError(): void {
    if (!this.error && !this.hudError && !this.bgmError) return;
    this.error = "";
    this.hudError = "";
    this.bgmError = "";
    this.emit();
  }

  closeReplay(): void {
    if (!this.replay && !this.loading && !this.error && !this.hudError) return;
    this.loadId++;
    this.player.pause();
    this.replay = null;
    this.filename = "";
    this.selected = 0;
    this.time = 0;
    this.playing = false;
    this.loading = false;
    this.settlement = false;
    this.error = "";
    this.hudError = "";
    this.volumes = [];
    this.muted = [];
    this.revision++;
    this.resumeBgmIfInterrupted();
    this.emit();
  }

  async loadFile(file: File): Promise<void> {
    const id = ++this.loadId;
    this.loading = true;
    this.playing = false;
    this.filename = file.name;
    this.error = "";
    this.hudError = "";
    this.replay = null;
    this.settlement = false;
    this.revision++;
    this.resumeBgmIfInterrupted();
    this.emit();
    try {
      const result = await this.player.load(file);
      if (id !== this.loadId) return;
      this.replay = result;
      this.selected = this.player.selected;
      this.volumes = result.audio.map(() => 0.7);
      this.muted = result.audio.map(() => false);
      this.applyVolumes();
      this.revision++;
    } catch (e) {
      if (id === this.loadId) {
        this.error = e instanceof Error ? e.message : String(e);
      }
    } finally {
      if (id === this.loadId) {
        this.loading = false;
        this.emit();
      }
    }
  }

  selectSong(index: number): void {
    if (!this.replay) return;
    this.player.select(index);
    this.selected = index;
    this.playing = false;
    this.applyVolumes();
    this.settlement = false;
    this.revision++;
    this.resumeBgmIfInterrupted();
    this.emit();
  }

  stepSong(delta: -1 | 1): void {
    const list = this.songs;
    if (list.length <= 1) return;
    const idx = list.findIndex((s) => s.index === this.selected);
    const next = list[(idx + delta + list.length) % list.length];
    if (next) this.selectSong(next.index);
  }

  async seek(time: number): Promise<void> {
    if (!this.replay) return;
    const clamped = Math.max(0, Math.min(this.duration, time));
    this.settlement = false;
    this.time = clamped;
    await this.run(() => this.player.seek(clamped));
    this.revision++;
    this.emit();
  }

  async fastForward(delta = 5): Promise<void> {
    if (!this.replay) return;
    await this.seek(this.time + delta);
  }

  async togglePlay(): Promise<void> {
    if (!this.replay) return;
    if (this.player.playing) {
      this.player.pause();
      this.playing = false;
      this.resumeBgmIfInterrupted();
      this.emit();
    } else {
      if (this.settlement) {
        this.settlement = false;
        this.revision++;
      }
      if (this.bgmResumeTimer !== null) {
        window.clearTimeout(this.bgmResumeTimer);
        this.bgmResumeTimer = null;
        this.bgmResumeOnStop = true;
      } else if (this.bgmPlaying) {
        this.bgmResumeOnStop = true;
        this.bgmPlaying = false;
        void this.bgm.pause();
      }
      await this.run(() => this.player.play());
      this.playing = this.player.playing;
      if (!this.playing) this.resumeBgmIfInterrupted();
      this.emit();
    }
  }

  toggleSettlement(): void {
    if (!this.replay) return;
    const wasPlaying = this.playing || this.player.playing;
    this.player.pause();
    this.playing = false;
    this.settlement = !this.settlement;
    this.revision++;
    if (wasPlaying) this.resumeBgmIfInterrupted();
    this.emit();
  }

  toggleMasterMute(): void {
    this.masterMuted = !this.masterMuted;
    this.bgm.setVolume(this.masterMuted ? 0 : 1);
    this.applyVolumes();
    this.emit();
  }

  setLaneVolume(index: number, value: number): void {
    const v = Math.max(0, Math.min(1, value));
    this.volumes[index] = v;
    if (v > 0 && this.muted[index]) this.muted[index] = false;
    this.applyVolumes();
    this.emit();
  }

  toggleLaneMute(index: number): void {
    this.muted[index] = !this.muted[index];
    this.applyVolumes();
    this.emit();
  }

  applyVolumePreset(preset: "balanced" | "vocal" | "accompaniment"): void {
    const lanes = this.lanes;
    if (!lanes.length) return;
    const vocal = this.vocalLane;
    const acc = this.accompanimentLane;
    if (preset === "balanced") {
      for (const l of lanes) {
        this.volumes[l.index] = 0.7;
        this.muted[l.index] = false;
      }
    } else if (preset === "vocal" && vocal) {
      if ((this.volumes[vocal.index] ?? 0) < 0.01) this.volumes[vocal.index] = 0.7;
      this.muted[vocal.index] = false;
      if (acc) this.muted[acc.index] = true;
    } else if (preset === "accompaniment" && acc) {
      if ((this.volumes[acc.index] ?? 0) < 0.01) this.volumes[acc.index] = 0.7;
      this.muted[acc.index] = false;
      if (vocal) this.muted[vocal.index] = true;
    }
    this.applyVolumes();
    this.emit();
  }

  private clearBgmResumeTimer(): void {
    if (this.bgmResumeTimer !== null) {
      window.clearTimeout(this.bgmResumeTimer);
      this.bgmResumeTimer = null;
    }
  }

  private resumeBgmIfInterrupted(): void {
    if (!this.bgmResumeOnStop) return;
    this.bgmResumeOnStop = false;
    this.clearBgmResumeTimer();
    this.bgmResumeTimer = window.setTimeout(() => {
      this.bgmResumeTimer = null;
      if (this.playing) {
        this.bgmResumeOnStop = true;
        return;
      }
      this.bgmError = "";
      this.bgmPlaying = true;
      this.emit();
      void this.bgm
        .play()
        .then(() => {
          if (!this.playing) {
            this.bgmPlaying = this.bgm.playing;
            this.emit();
          }
        })
        .catch((e) => {
          this.bgmPlaying = false;
          this.bgmError = e instanceof Error ? e.message : String(e);
          this.emit();
        });
    }, 800);
  }

  async toggleBgm(): Promise<void> {
    if (this.playing) return;
    this.bgmError = "";
    this.bgmResumeOnStop = false;
    this.clearBgmResumeTimer();
    try {
      if (this.bgmPlaying) {
        await this.bgm.pause();
        this.bgmPlaying = false;
      } else {
        await this.bgm.play();
        this.bgmPlaying = this.bgm.playing;
      }
    } catch (e) {
      this.bgmPlaying = false;
      this.bgmError = e instanceof Error ? e.message : String(e);
    }
    this.emit();
  }

  /** Export vocal-only track encoded as MP3 via WASM LAME. */
  async exportVocalOnly(): Promise<void> {
    const vocal = this.vocalLane;
    if (!this.replay || !vocal || this.exporting) return;
    this.exporting = true;
    this.exportProgress = 0;
    this.error = "";
    this.emit();
    try {
      const mp3 = await exportOggLanesToMp3([vocal.ogg], (pct) => {
        if (pct !== this.exportProgress) {
          this.exportProgress = pct;
          this.emit();
        }
      });
      triggerDownload(mp3, `${this.exportNamePrefix()}_纯人声.mp3`);
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.exporting = false;
      this.exportProgress = 0;
      this.emit();
    }
  }

  /** Mix vocal + accompaniment at original volume (1.0 each) and export as MP3 via WASM LAME. */
  async exportWithAccompaniment(): Promise<void> {
    const vocal = this.vocalLane;
    const acc = this.accompanimentLane;
    if (!this.replay || !vocal || !acc || this.exporting) return;
    this.exporting = true;
    this.exportProgress = 0;
    this.error = "";
    this.emit();
    try {
      const mp3 = await exportOggLanesToMp3([vocal.ogg, acc.ogg], (pct) => {
        if (pct !== this.exportProgress) {
          this.exportProgress = pct;
          this.emit();
        }
      });
      triggerDownload(mp3, `${this.exportNamePrefix()}.mp3`);
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.exporting = false;
      this.exportProgress = 0;
      this.emit();
    }
  }

  /** Called every Pixi ticker frame. */
  tick(): void {
    if (!this.replay) {
      this.time = 0;
      this.playing = false;
      return;
    }
    const wasPlaying = this.playing;
    this.time = this.player.time;
    this.playing = this.player.playing;
    if (
      (wasPlaying || this.player.playing) &&
      this.player.duration > 0 &&
      this.time >= this.player.duration - 0.01
    ) {
      if (this.player.playing) this.player.pause();
      this.playing = false;
      this.settlement = true;
      this.revision++;
      this.resumeBgmIfInterrupted();
      this.emit();
    } else if (wasPlaying !== this.playing) {
      if (!this.playing) this.resumeBgmIfInterrupted();
      this.emit();
    }
  }

  dispose(): void {
    this.loadId++;
    this.clearBgmResumeTimer();
    this.listeners.clear();
    this.bgm.dispose();
    void this.player.dispose();
  }
}
