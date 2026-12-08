import { SRP } from "./parser.ts";
import type { ParserMessage } from "./types.ts";
declare const self: {
  onmessage: ((event: MessageEvent<ArrayBuffer>) => void) | null;
  postMessage(message: ParserMessage, transfer?: Transferable[]): void;
};
const worker = self;
worker.onmessage = ({ data }) => {
  try {
    const result = SRP.parse(data, (message) => worker.postMessage({ type: "progress", message }));
    worker.postMessage({ type: "result", result }, [
      ...new Set(result.downloads.map((d) => d.bytes.buffer)),
    ]);
  } catch (error) {
    worker.postMessage({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
