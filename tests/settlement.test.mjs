import { test } from "vitest";
import assert from "node:assert/strict";
import { Hud, canvasHeightRatio } from "../packages/hud/src/renderer.ts";
import { SRP } from "../packages/core/src/index.ts";

// Synthetic current-version envelope; survival has no real specimen in the local corpus.
function fixture(mode, rank = 12) {
  const header = Buffer.alloc(132),
    extra = Buffer.alloc(72);
  header.write("SSRP");
  header.writeUInt32LE(0x01160011, 4);
  header[58] = mode << 1;
  for (const [offset, value] of [
    [0, 111],
    [4, 222],
    [8, 33],
    [12, 44],
    [30, 98765],
  ])
    extra.writeUInt32LE(value, offset);
  extra[23] = rank;
  extra.writeFloatLE(0, 26);
  extra.set([1, 2, 3, 4, 5], 18);
  extra.set([6, 7, 8, 9, 10], 63);
  extra[62] = 81;
  extra[68] = 94;
  extra[69] = 150;
  extra[70] = 150;
  extra[71] = 39;
  return Buffer.concat([
    header,
    Buffer.alloc(8 + 4 + 24 + 24 + 2 + 240),
    extra,
    Buffer.alloc(72, 255),
    Buffer.alloc(8 + 8),
  ]);
}

test("native settlement modes preserve recorded totals and both block-zero judgement rows", () => {
  for (const [mode, kind] of [
    [0, "normal"],
    [1, "relay"],
    [2, "survival"],
    [3, "duet"],
    [4, "normal"],
  ]) {
    const raw = fixture(mode),
      original = Buffer.from(raw),
      replay = SRP.parse(Uint8Array.from(raw).buffer),
      data = replay.metadata.settlement;
    assert.equal(data.kind, kind);
    assert.equal(data.supported, mode < 4);
    assert.deepEqual(raw, original);
    if (mode > 0 && mode < 4) {
      assert.equal(data.group.total, 98765);
      assert.equal(data.group.combo, 44);
      assert.equal(data.group.coefficient, 0);
      assert.equal(data.group.judgements[1].perfect, 10);
      assert.equal(data.group.miniCompletion, 150);
      assert.equal(data.group.hearts, 150);
    } else if (mode === 0) {
      assert.equal(data.players[0].combo, 33);
      assert.equal(data.players[0].total, 98765);
      assert.equal(data.players[0].rank, "SS");
    }
  }
  for (const [rank, name] of [
    "E",
    "D",
    "C",
    "B",
    "A",
    "S",
    "bronze",
    "silver",
    "gold",
    "superstar",
    "SC",
    "SP",
    "SS",
    null,
  ].entries())
    assert.equal(SRP.settlement(fixture(0, rank).subarray(434, 506), 0).rank, name);
});

// The game-style HUD never acquires the workbench's per-side percentage display.
test("duet and relay settlement ignore the TV panel selection", () => {
  assert.equal(
    canvasHeightRatio({ metadata: { settlement: { kind: "survival" } } }, "tv"),
    307 / 923,
  );
  for (const kind of ["duet", "relay", "survival"]) {
    const sprites = [],
      numbers = [];
    const hud = {
      width: 1024,
      height: 576,
      scene: { scale: { set() {} } },
      begin() {},
      end() {},
      label() {},
      sprite(key) {
        sprites.push(key);
      },
      number(value, key) {
        numbers.push(key);
      },
    };
    Hud.prototype.settlement.call(
      hud,
      {
        metadata: {
          names: ["", "甲", "乙"],
          settlement: {
            supported: true,
            kind,
            players: [],
            group: {
              judgements: [{}, {}],
              rapport: 80,
              rank: 0,
            },
          },
        },
        streams: [],
        scores: [],
      },
      "tv",
    );
    assert.ok(sprites.includes("hezuojiesuan"));
    assert.ok(!sprites.includes("jiesuantv"));
    assert.ok(!numbers.includes("tv"));
    if (kind === "survival") {
      assert.deepEqual(sprites, ["hezuojiesuan", "complete_sign"]);
      assert.equal(numbers.filter((key) => key === "groupBasic").length, 5);
    }
  }
});

test("TV settlement renders 0.00 when percentage score is unavailable", () => {
  const numbers = [];
  const hud = {
    width: 1024,
    height: 576,
    scene: { scale: { set() {} } },
    begin() {},
    end() {},
    label() {},
    sprite() {},
    number(value, key) {
      numbers.push([value, key]);
    },
  };
  Hud.prototype.settlement.call(
    hud,
    {
      metadata: {
        names: ["", "甲"],
        songIds: [0],
        settlement: { supported: true, kind: "normal", players: [], group: null },
      },
      streams: [],
      scores: [],
    },
    "tv",
  );
  assert.deepEqual(numbers, [["0.00", "tv"]]);
});
