import bgmUrl from "./assets/audio/BGMusic.ogg";

// Per-channel sample offsets from analysis/full/bgm-playback-review.md.
const RATE = 44100;
const LOOP_START = 1024257 / RATE;
const LOOP_END = 6572323 / RATE;
const FADE_SEC = 0.3;

let preloadedData: Promise<ArrayBuffer> | null = null;

/** Pre-fetch BGMusic.ogg into memory during the loading screen so playback starts immediately. */
export function preloadBgm(): Promise<ArrayBuffer> {
  if (!preloadedData) {
    preloadedData = fetch(bgmUrl).then(async (response) => {
      if (!response.ok) throw new Error(`BGM 加载失败：HTTP ${response.status}`);
      return response.arrayBuffer();
    });
    preloadedData.catch(() => {
      preloadedData = null;
    });
  }
  return preloadedData;
}

export interface BgmController {
  readonly playing: boolean;
  play(): Promise<void>;
  pause(): Promise<void>;
  setVolume(value: number): void;
  dispose(): void;
}

export function createBgm(initialVolume = 0.35): BgmController {
  let context: AudioContext | null = null;
  let gain: GainNode | null = null;
  let source: AudioBufferSourceNode | null = null;
  let volume = Math.max(0, Math.min(1, initialVolume));
  let active = false;
  let fadeToken = 0;
  let suspendTimer: number | null = null;

  const clearSuspendTimer = () => {
    if (suspendTimer !== null) {
      window.clearTimeout(suspendTimer);
      suspendTimer = null;
    }
  };

  return {
    get playing() {
      return active;
    },
    async play() {
      const token = ++fadeToken;
      clearSuspendTimer();
      if (!context) {
        context = new AudioContext({ sampleRate: RATE });
        gain = context.createGain();
        gain.gain.value = 0;
        gain.connect(context.destination);
      }
      await context.resume();
      if (token !== fadeToken || !context || !gain) return;
      try {
        if (!source) {
          const raw = (await preloadBgm()).slice(0);
          const buffer = await context.decodeAudioData(raw);
          if (token !== fadeToken || !context || !gain) return;
          if (buffer.numberOfChannels !== 2 || buffer.duration < LOOP_END - 1 / RATE) {
            throw new Error("BGM 声道或长度不符合循环参数");
          }
          source = context.createBufferSource();
          source.buffer = buffer;
          source.loop = true;
          source.loopStart = LOOP_START;
          source.loopEnd = LOOP_END;
          source.connect(gain);
          source.start(0);
        }
        active = true;
        const now = context.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(volume, now + FADE_SEC);
      } catch (error) {
        active = false;
        if (context?.state === "running") await context.suspend();
        throw error;
      }
    },
    async pause() {
      const token = ++fadeToken;
      clearSuspendTimer();
      if (!context || !gain || !active) {
        active = false;
        return;
      }
      active = false;
      const now = context.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + FADE_SEC);
      suspendTimer = window.setTimeout(() => {
        suspendTimer = null;
        if (token === fadeToken && !active && context?.state === "running") {
          void context.suspend().catch(() => {});
        }
      }, FADE_SEC * 1000 + 30);
    },
    setVolume(value: number) {
      volume = Math.max(0, Math.min(1, value));
      if (active && gain && context) {
        const now = context.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(volume, now + 0.05);
      }
    },
    dispose() {
      fadeToken++;
      active = false;
      clearSuspendTimer();
      try {
        source?.stop();
        source?.disconnect();
      } catch {
        // ignore
      }
      source = null;
      gain = null;
      void context?.close();
      context = null;
    },
  };
}
