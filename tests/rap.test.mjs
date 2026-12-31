import { test } from "vitest";
import assert from "node:assert/strict";
import { Assets, CanvasTextMetrics, Texture, TextureSource } from "pixi.js";
import { Hud } from "../packages/hud/src/renderer.ts";
import { Chart } from "../packages/core/src/chart.ts";
import { PercentScore } from "../packages/core/src/percent-score.ts";
import { Player } from "../packages/core/src/index.ts";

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
  const load = Assets.load,
    measure = CanvasTextMetrics.measureText,
    sources = [];
  CanvasTextMetrics.measureText = () => ({ width: 20 });
  let hud;
  try {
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
      [0.99, { 0: 2 }, "rapGreen"],
      [1, { 0: 1 }, null],
      [1.1, {}, "rapWhite"],
      [1.1, { 0: 2 }, "rapGreen"],
      [1.1, { 0: 1 }, null],
      [1.1, { 0: 4 }, "rapYellow"],
      [0, { 0: 4 }, "rapYellow"],
      [0.99, { 0: 1 }, null],
      [0.98, {}, "rapBlue"],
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
      assert.equal(
        calls.filter((c) => /^rap(Blue|White|Green|Red|Yellow)$/.test(c[0])).length,
        key ? 1 : 0,
      );
      if (key) {
        assert.ok(bar, key);
        assert.equal(bar[3], 8);
        assert.ok(bar[4] > 50);
      }
      const tails = calls.filter((c) => c[0] === "sentenceTail");
      assert.equal(tails.length, 1);
      const geometry = Chart.geometry(Chart.prepare(s), time, 1024);
      assert.deepEqual(tails[0].slice(1, 5), [geometry.rapBars[0].tail.x - 6, 119, 12, 85]);
      assert.ok(!calls.some((c) => ["star", "headCore", "left", "middle", "right"].includes(c[0])));
    }
    for (const duet of [false, true]) {
      const mixed = score();
      if (duet) mixed.duetRoles = [3, 3, 3];
      const player = new Player();
      player.duration = 10;
      player.replay = {
        scores: [{ ...mixed, stream: 0 }],
        streams: [
          {
            index: 0,
            missing: [],
            records: [
              { time: 0, pitch: 72, duetPitch: 72, changes: [] },
              { time: 1.2, pitch: 0, duetPitch: 0, changes: [] },
              { time: 5.7, pitch: 72, duetPitch: 0, changes: [] },
              { time: 6.2, pitch: 0, duetPitch: 72, changes: [] },
            ],
          },
        ],
      };
      for (const panel of ["normal", "tv"])
        for (const [time, count] of [
          [0.5, 2],
          [1, 2], // Rap starts, but the recorded pitch has not changed.
          [1.199, 2],
          [1.2, 0],
          [4.9, 0], // No automatic reappearance in the sentence gap.
          [5.699, 0],
          [5.7, 1], // Nonzero pitch can return before the singing sentence.
          [6, 1],
          [6.2, 1], // Each performer follows their own pitch record.
          [1.5, 0],
          [1.199, 2], // Rewind restores the earlier recorded visibility.
        ]) {
          await player.seek(time);
          calls.length = 0;
          hud.update({
            score: mixed,
            time,
            duration: 10,
            duet,
            panel,
            state: player.state,
          });
          assert.equal(calls.filter((c) => c[0] === "cursor").length, count);
          if (!count) assert.deepEqual(hud.poses, [null, null]);
        }
    }
    const layout = Chart.layout(Chart.prepare(s), 0, 1024),
      crossing = 1 + (layout.anchor - 187) / layout.speed;
    const frame = (time, results = {}) => {
      calls.length = 0;
      hud.update({ score: s, time, duration: 10, state: { rapResults: results } });
      return calls.filter((c) => c[0].startsWith("rapFlash")).length;
    };
    for (const delay of [0.001, 0.06]) {
      hud.reset();
      hud.reducedMotion = false;
      assert.equal(frame(crossing - 0.001), 0);
      const trigger = crossing + delay;
      assert.equal(frame(trigger), 3);
      assert.equal(hud.rapFlashAt, trigger);
      assert.equal(frame(trigger + 0.02, { 0: 2 }), 3);
      for (const [key, blendMode] of [
        ["rapFlashBack", "normal"],
        ["rapFlashGlow", "add"],
        ["rapFlashLine", "add"],
      ]) {
        const flash = hud.sprites.find(
          (sprite) => sprite.visible && sprite.texture === hud.textures[key],
        );
        assert.ok(Math.abs(flash.alpha - 1) < 1e-10);
        assert.equal(flash.blendMode, blendMode);
      }
      assert.equal(frame(trigger + 0.02, { 0: 2 }), 3); // Paused frame does not retrigger.
      assert.equal(hud.rapFlashAt, trigger);
      assert.equal(frame(trigger + 0.041), 0);
      assert.equal(frame(crossing - 0.001), 0); // Rewind clears the old pulse.
    }
    for (const results of [{ 0: 0 }, { 0: 1 }, { 0: 2 }, { 0: 4 }]) {
      hud.reset();
      frame(crossing - 0.001, results);
      assert.equal(frame(crossing + 0.001, results), 0);
      assert.equal(frame(crossing + 0.021, results), 0);
    }
    hud.reset();
    assert.equal(frame(crossing + 0.02), 0); // Seeking does not invent a crossing event.
    hud.reset();
    hud.reducedMotion = true;
    frame(crossing - 0.001);
    assert.equal(frame(crossing + 0.001), 0);
    assert.equal(frame(crossing + 0.021), 0);
  } finally {
    Assets.load = load;
    CanvasTextMetrics.measureText = measure;
    hud?.destroy();
    sources.forEach((s) => s.destroy());
  }
});
