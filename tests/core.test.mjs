import { test } from "vitest";
import assert from "node:assert/strict";
import { Player, SRP, Chart, PercentScore, before, wav } from "../packages/core/src/index.ts";

test("class static APIs also work as detached callbacks", () => {
  for (const api of [SRP, Chart, PercentScore]) assert.equal(typeof api, "function");
  const { parse } = SRP;
  const { prepare, geometry } = Chart;
  const { count } = PercentScore;
  assert.throws(() => parse(new ArrayBuffer(4)), /数据截断/);
  assert.deepEqual(geometry(prepare(null), 0, 1024), Chart.geometry(Chart.prepare(null), 0, 1024));
  assert.equal(count({ start: 0, end: 1 }), 44);
});

test("binary lookup and energy behavior preserve boundaries", () => {
  assert.equal(before([{ time: 1 }, { time: 2 }, { time: 2 }], 2, "time"), 2);
  assert.equal(before([], 2, "time"), -1);
  const records = [{ changes: [{ field: 6, value: 0 }] }, { changes: [{ field: 6, value: 80 }] }];
  assert.deepEqual(Chart.prepareEnergy(records), [
    { ...records[0], energyValue: 0, displayEnergy: 50 },
    { ...records[1], energyValue: 80, displayEnergy: 80 },
  ]);
  assert.deepEqual(Chart.settleFinalSentence({ phraseRatio: 0.5 }, 10, 10), { phraseRatio: 0 });
});

class FakeContext {
  currentTime = 10;
  sampleRate = 22050;
  destination = {};
  sources = [];
  async resume() {}
  createBufferSource() {
    const source = {
      connect() {},
      disconnect() {},
      stop() {
        source.stopped = true;
      },
      start(...args) {
        source.args = args;
      },
    };
    this.sources.push(source);
    return source;
  }
  createGain() {
    return {
      gain: {
        value: 0,
        setValueAtTime(v) {
          this.value = v;
        },
      },
      connect() {},
      disconnect() {},
    };
  }
  async close() {
    this.closed = true;
  }
}
function transport() {
  const p = new Player(),
    context = new FakeContext();
  p.context = context;
  p.replay = {
    metadata: { clockScale: 2 },
    streams: [
      { index: 0, records: [{ time: 30 }], missing: [] },
      { index: 1, records: [{ time: 50 }], missing: [] },
    ],
    audio: [
      { stream: 0, start: 1 },
      { stream: 1, start: 0 },
    ],
  };
  p.buffers = [{ duration: 10 }, { duration: 20 }];
  p.gains = [context.createGain(), context.createGain()];
  p.select(0);
  return { p, context };
}
test("transport schedules only selected stream and uses scaled audio clock", async () => {
  const { p, context } = transport();
  assert.equal(p.duration, 30);
  await p.seek(4);
  await p.play();
  assert.equal(context.sources.length, 1);
  assert.deepEqual(context.sources[0].args, [10.04, 1]);
  context.currentTime = 12.04;
  assert.ok(Math.abs(p.time - 8) < 1e-8);
  p.pause();
  assert.equal(p.playing, false);
  assert.equal(context.sources[0].stopped, true);
  p.select(1);
  assert.equal(p.duration, 50);
  assert.equal(p.time, 0);
  p.setVolume(1, 0.25);
  assert.equal(p.gains[1].gain.value, 0.25);
  p.select(1);
  assert.equal(p.gains[1].gain.value, 0.7);
  assert.throws(() => p.setVolume(1, NaN));
  assert.throws(() => p.select(99));
  await assert.rejects(p.seek(NaN));
  await p.dispose();
  assert.equal(context.closed, true);
});
test("pause invalidates an in-flight resume", async () => {
  const { p, context } = transport();
  let resume;
  context.resume = () =>
    new Promise((resolve) => {
      resume = resolve;
    });
  const pending = p.play();
  p.pause();
  resume();
  await pending;
  assert.equal(p.playing, false);
  assert.equal(context.sources.length, 0);
});
test("pause suspends running context, warmup resumes suspended context, and concurrent seek keeps playing", async () => {
  const { p, context } = transport();
  context.state = "suspended";
  let resumeCalls = 0;
  let suspendCalls = 0;
  const resolvers = [];
  context.resume = () => {
    resumeCalls++;
    return new Promise((resolve) => {
      resolvers.push(() => {
        context.state = "running";
        resolve();
      });
    });
  };
  context.suspend = async () => {
    suspendCalls++;
    context.state = "suspended";
  };

  p.warmup();
  assert.equal(resumeCalls, 1);
  resolvers.shift()();
  await Promise.resolve();

  await p.play();
  assert.equal(p.playing, true);
  assert.equal(resumeCalls, 1);
  p.pause();
  assert.equal(suspendCalls, 1);
  assert.equal(context.state, "suspended");

  const firstPlay = p.play();
  const secondSeek = p.seek(6);
  assert.equal(suspendCalls, 1);
  while (resolvers.length) resolvers.shift()();
  await Promise.all([firstPlay, secondSeek]);
  assert.equal(p.playing, true);
  assert.equal(p.time, 6);
});
test("WAV export clamps samples and writes interleaved PCM header", () => {
  const buffer = {
    numberOfChannels: 1,
    length: 3,
    sampleRate: 22050,
    getChannelData: () => new Float32Array([-2, 0, 2]),
  };
  const data = new DataView(wav(buffer));
  assert.equal(data.byteLength, 50);
  assert.equal(data.getUint32(24, true), 22050);
  assert.equal(data.getInt16(44, true), -32768);
  assert.equal(data.getInt16(48, true), 32767);
});
