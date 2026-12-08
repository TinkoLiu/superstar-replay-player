import { test } from "vitest";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { Chart } from "../packages/core/src/chart.ts";
import { PercentScore } from "../packages/core/src/percent-score.ts";

function score() {
  const words = ["<rap><sentence>一", "二", "三", "四", "</rap><sentence>五", "<sentence>唱"];
  return {
    notes: words.map((_, i) => ({
      track: 0,
      pitch: 72,
      velocity: 100,
      start: i + 1,
      end: i + 1.9,
    })),
    events: words.map((text, i) => ({ track: 0, kind: 5, time: i + 1, text })),
  };
}
const row = (time, value) => ({ time, changes: [{ field: 31, value }], phraseRatio: 0.5 });

test("Rap tags retain the closing sentence, omit pitch geometry and pitched targets", () => {
  const s = score(),
    p = Chart.prepare(s);
  assert.deepEqual(
    p.tokens.map((t) => t.rap),
    [true, true, true, true, true, false],
  );
  assert.equal(Chart.targetAt(s, 1.5), 0);
  assert.equal(Chart.targetAt(s, 6.5), 72);
  const mesh = Chart.geometry(p, 4, 1024);
  assert.ok(mesh.rapBars.length);
  assert.ok(mesh.stars.every((n) => n.x === mesh.drawGroups[0]?.star.x));
  assert.equal(
    p.notes.slice(0, 5).reduce((n, note) => n + PercentScore.count(note), 0),
    5,
  );
  assert.ok(PercentScore.count(p.notes[5]) > 1);
  const stream = { records: [row(1, 0), row(5, 0), row(6, 0), row(7, 0)], missing: [] };
  assert.ok(PercentScore.prepare(s, stream));
  assert.equal(PercentScore.at(PercentScore.prepare(s, stream)), 50);
});

test("TV percent includes Rap onset weights alongside sustained singing", () => {
  const s = score();
  const stream = {
    records: [
      { ...row(4.8, 0), phraseRatio: 1 },
      { ...row(5.8, 0), phraseRatio: 0 },
      { ...row(6.8, 0), phraseRatio: 0.5 },
      row(7, 0),
    ],
    missing: [],
  };
  const data = PercentScore.prepare(s, stream);
  assert.deepEqual(data.phrases.map((p) => p.weight).slice(0, 2), [4, 1]);
  const singing = data.phrases[2].weight;
  assert.equal(PercentScore.at(data), (100 * (4 + singing * 0.5)) / (5 + singing));
  assert.equal(PercentScore.at(data, 4.8), 100);
  assert.equal(PercentScore.at(data, 5.8), 80);
  assert.equal(PercentScore.at(data, 4.8), 100);
});

test("field 31 restores four high-to-low judgments and rewinds without future colors", () => {
  const s = score(),
    stream = { records: [row(1.2, 0xfc00), row(4.1, 0x1b03), row(5.1, 0x1bff)], missing: [] };
  assert.deepEqual(Chart.rapAt(s, stream, 0), {});
  assert.deepEqual(Chart.rapAt(s, stream, 1.5), { 0: 2 });
  assert.deepEqual(Chart.rapAt(s, stream, 4.2), { 0: 2, 1: 4, 2: 1 });
  assert.deepEqual(Chart.rapAt(s, stream, 5.2), { 0: 2, 1: 4, 2: 1 });
  assert.deepEqual(Chart.rapAt(s, stream, 1.5), { 0: 2 });
});

test("Rap judgments count words, not newline-only MIDI events", () => {
  const s = score();
  s.events.splice(4, 0, { track: 0, kind: 5, time: 4.2, text: "\r" });
  const stream = { records: [row(5.2, 0xfc00)], missing: [] };
  assert.deepEqual(Chart.rapAt(s, stream, 5.2), { 5: 2 });
});

test("Rap state is track-local, including standalone tag events", () => {
  const s = score();
  s.events = [
    { track: 0, kind: 5, time: 0, text: "<rap>" },
    { track: 0, kind: 5, time: 1, text: "<sentence>说" },
    { track: 1, kind: 5, time: 2, text: "<sentence>唱" },
  ];
  assert.deepEqual(
    Chart.prepare(s).tokens.map((t) => t.rap),
    [true, false],
  );
});

test("Rap HUD draws native blue/white/judged bars without pitched stars", async () => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  const { Assets, Texture, TextureSource, CanvasTextMetrics } =
    await import("../packages/hud/node_modules/pixi.js/lib/index.mjs");
  const load = Assets.load,
    measure = CanvasTextMetrics.measureText,
    sources = [];
  CanvasTextMetrics.measureText = () => ({ width: 20 });
  let hud;
  try {
    const { Hud } = await server.ssrLoadModule("/packages/hud/src/renderer.ts");
    Assets.load = async () => {
      const source = new TextureSource({ width: 1024, height: 576 });
      sources.push(source);
      return new Texture({ source });
    };
    hud = await Hud.create();
    hud.label = () => ({});
    const calls = [],
      sprite = hud.sprite.bind(hud);
    hud.sprite = (...args) => {
      calls.push(args);
      return sprite(...args);
    };
    const s = score();
    s.notes = s.notes.slice(0, 1);
    s.events = s.events.slice(0, 1);
    for (const [time, results, key] of [
      [0, {}, "rapBlue"],
      [0.99, { 0: 2 }, "rapBlue"],
      [1, { 0: 1 }, "rapBlue"],
      [1.1, {}, "rapWhite"],
      [1.1, { 0: 2 }, "rapGreen"],
      [1.1, { 0: 1 }, "rapRed"],
      [1.1, { 0: 4 }, "rapYellow"],
      [0, { 0: 4 }, "rapBlue"],
    ]) {
      calls.length = 0;
      hud.update({
        score: s,
        time,
        duration: 10,
        state: { rapResults: results },
        duet: false,
        panel: "normal",
      });
      const bar = calls.find((c) => c[0] === key);
      assert.ok(bar, key);
      assert.equal(calls.filter((c) => /^rap(Blue|White|Green|Red|Yellow)$/.test(c[0])).length, 1);
      assert.equal(bar[3], 8);
      assert.ok(bar[4] > 50);
      assert.ok(
        !calls.some((c) =>
          ["star", "headCore", "sentenceTail", "left", "middle", "right"].includes(c[0]),
        ),
      );
    }
    const layout = Chart.layout(Chart.prepare(s), 0, 1024),
      crossing = 1 + (layout.anchor - 187) / layout.speed;
    for (const [age, reduced, expected] of [
      [-0.001, false, 0],
      [0.02, false, 3],
      [0.041, false, 0],
      [0.02, true, 0],
      [0.02, false, 3],
    ]) {
      calls.length = 0;
      hud.reducedMotion = reduced;
      hud.update({
        score: s,
        time: crossing + age,
        duration: 10,
        state: { rapResults: { 0: 2 } },
        duet: false,
        panel: "normal",
      });
      assert.equal(calls.filter((c) => c[0].startsWith("rapFlash")).length, expected);
      if (expected) {
        const glow = hud.sprites.find(
          (sprite) => sprite.visible && sprite.texture === hud.textures.rapFlashGlow,
        );
        assert.ok(Math.abs(glow.alpha - 1) < 1e-10);
        assert.equal(glow.blendMode, "add");
      }
    }
  } finally {
    Assets.load = load;
    CanvasTextMetrics.measureText = measure;
    hud?.destroy();
    sources.forEach((s) => s.destroy());
    await server.close();
  }
});
