import { test } from "vitest";
import assert from "node:assert/strict";
import { completedPhraseTotals, Player } from "../packages/core/src/index.ts";

test("completed phrase uses last pre-boundary value and rejects missing intervals", () => {
  const rows = [
    { time: 1, phraseRatio: 0.3 },
    { time: 2, phraseRatio: 0.8 },
    { time: 3, phraseRatio: 0 },
  ];
  assert.deepEqual(completedPhraseTotals(rows, [{ start: 1, end: 3 }], []), [
    { time: 3, value: 0.8 },
  ]);
  assert.deepEqual(completedPhraseTotals(rows, [{ start: 2.5, end: 3 }], []), [
    { time: 3, value: null },
  ]);
  assert.deepEqual(completedPhraseTotals(rows, [{ start: 1, end: 3 }], [{ start: 2.5, end: 4 }]), [
    { time: 3, value: null },
  ]);
  assert.deepEqual(completedPhraseTotals(rows, [{ start: 1, end: 3 }], [{ start: 3, end: 4 }]), [
    { time: 3, value: 0.8 },
  ]);
  assert.deepEqual(completedPhraseTotals([], [{ start: 1, end: 3 }], []), [
    { time: 3, value: null },
  ]);
});

test("load rejects globally audio-less replay and terminates worker", async () => {
  const oldWorker = globalThis.Worker;
  let terminated = false;
  globalThis.Worker = class {
    postMessage() {
      queueMicrotask(() => this.onmessage({ data: { type: "result", result: { audio: [] } } }));
    }
    terminate() {
      terminated = true;
    }
  };
  const player = new Player();
  player.context = { currentTime: 0, close: async () => {} };
  try {
    await assert.rejects(
      player.load({ size: 4, name: "empty.srp", arrayBuffer: async () => new ArrayBuffer(4) }),
      /录像没有可播放的音频包/,
    );
    assert.equal(terminated, true);
    assert.equal(player.replay, null);
  } finally {
    globalThis.Worker = oldWorker;
    await player.dispose();
  }
});
