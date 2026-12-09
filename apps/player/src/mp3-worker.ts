import { createMp3Encoder, type WasmMediaEncoder } from "wasm-media-encoders";

interface EncodeRequest {
  id: number;
  sampleRate: number;
  channels: ArrayBuffer[];
}

const CHUNK_SAMPLES = 32768;
let encoderPromise: Promise<WasmMediaEncoder<"audio/mpeg">> | null = null;

function getEncoder(): Promise<WasmMediaEncoder<"audio/mpeg">> {
  encoderPromise ??= createMp3Encoder();
  return encoderPromise;
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<EncodeRequest>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

workerScope.onmessage = async (event: MessageEvent<EncodeRequest>) => {
  const { id, sampleRate, channels } = event.data;
  try {
    const encoder = await getEncoder();
    const channelArrays = channels.map((buf) => new Float32Array(buf));
    const channelCount: 1 | 2 = channelArrays.length >= 2 ? 2 : 1;
    encoder.configure({
      channels: channelCount,
      sampleRate,
      bitrate: 192,
    });

    const total = channelArrays[0]?.length ?? 0;
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let lastPct = -1;

    for (let offset = 0; offset < total; offset += CHUNK_SAMPLES) {
      const end = Math.min(offset + CHUNK_SAMPLES, total);
      const slice = channelArrays.slice(0, channelCount).map((ch) => ch.subarray(offset, end));
      const encoded = encoder.encode(slice);
      if (encoded.length > 0) {
        const copy = encoded.slice();
        chunks.push(copy);
        totalBytes += copy.length;
      }
      const pct = total > 0 ? Math.min(99, Math.round((end / total) * 100)) : 99;
      if (pct !== lastPct) {
        lastPct = pct;
        workerScope.postMessage({ id, type: "progress", progress: pct });
      }
    }

    const tail = encoder.finalize();
    if (tail.length > 0) {
      const copy = tail.slice();
      chunks.push(copy);
      totalBytes += copy.length;
    }

    const out = new Uint8Array(totalBytes);
    let pos = 0;
    for (const chunk of chunks) {
      out.set(chunk, pos);
      pos += chunk.length;
    }

    workerScope.postMessage({ id, type: "done", buffer: out.buffer }, [out.buffer]);
  } catch (e) {
    workerScope.postMessage({
      id,
      type: "error",
      error: e instanceof Error ? e.message : String(e),
    });
  }
};
