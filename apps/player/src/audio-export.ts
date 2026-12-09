type WorkerResponse =
  | { id: number; type: "progress"; progress: number }
  | { id: number; type: "done"; buffer: ArrayBuffer }
  | { id: number; type: "error"; error?: string };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<
  number,
  {
    resolve: (buf: ArrayBuffer) => void;
    reject: (err: Error) => void;
    onProgress?: (pct: number) => void;
  }
>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./mp3-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const entry = pending.get(msg.id);
      if (!entry) return;
      if (msg.type === "progress") {
        entry.onProgress?.(msg.progress);
        return;
      }
      pending.delete(msg.id);
      if (msg.type === "done") entry.resolve(msg.buffer);
      else entry.reject(new Error(msg.error || "MP3 编码失败"));
    };
    worker.onerror = (event) => {
      const err = new Error(event.message || "MP3 编码线程异常");
      for (const entry of pending.values()) entry.reject(err);
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

/**
 * Decode 1+ Ogg tracks (mixing at 1.0 gain each when >1) via Web Audio
 * and encode to 192 kbps MP3 off the main thread in a dedicated Web Worker.
 */
export async function exportOggLanesToMp3(
  oggs: Uint8Array<ArrayBuffer>[],
  onProgress?: (pct: number) => void,
): Promise<Blob> {
  if (oggs.length === 0) throw new Error("没有可导出的音轨");

  onProgress?.(0);
  const decoded = await decodeAll(oggs);
  const buffer = decoded.length === 1 ? decoded[0] : await mixBuffers(decoded);
  onProgress?.(5);

  const channelCount = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const channels: ArrayBuffer[] = [];
  for (let c = 0; c < channelCount; c++) {
    channels.push(buffer.getChannelData(c).slice().buffer);
  }

  const mp3Buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, {
      resolve,
      reject,
      onProgress: onProgress ? (p) => onProgress(5 + Math.round((p * 94) / 100)) : undefined,
    });
    getWorker().postMessage({ id, sampleRate: buffer.sampleRate, channels }, channels);
  });

  onProgress?.(100);
  return new Blob([mp3Buffer], { type: "audio/mpeg" });
}

async function decodeAll(oggs: Uint8Array<ArrayBuffer>[]): Promise<AudioBuffer[]> {
  const probe = new AudioContext();
  try {
    return await Promise.all(
      oggs.map((bytes) => probe.decodeAudioData(bytes.slice().buffer)),
    );
  } finally {
    await probe.close();
  }
}

async function mixBuffers(decoded: AudioBuffer[]): Promise<AudioBuffer> {
  const sampleRate = decoded[0].sampleRate;
  const channels = Math.max(...decoded.map((b) => b.numberOfChannels), 1);
  const length = Math.max(...decoded.map((b) => Math.ceil(b.duration * sampleRate)), 1);

  const offline = new OfflineAudioContext(channels, length, sampleRate);
  for (const buf of decoded) {
    const src = offline.createBufferSource();
    src.buffer = buf;
    const gain = offline.createGain();
    gain.gain.value = 1;
    src.connect(gain);
    gain.connect(offline.destination);
    src.start(0);
  }
  return offline.startRendering();
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
