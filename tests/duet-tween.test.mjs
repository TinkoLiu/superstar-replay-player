import { test } from "vitest";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { Chart } from "../packages/core/src/chart.ts";

test("native replay separates sorted ratio slots from fixed pitch rows", () => {
  const state = { phraseRatio: 0.8, duetLevel: 0.3 };
  assert.equal(Chart.isDuet({ duetRoles: [1, 3] }, { records: [] }), true);
  assert.equal(Chart.isDuet(null, { records: [{ changes: [{ field: 40 }] }] }), true);
  assert.equal(Chart.isDuet(null, { records: [] }), false);
  for (const [role, left, right] of [
    [0, 0, 0],
    [1, 0.8, 0],
    [2, 0, 0.8],
    [3, 0.3, 0.8],
  ]) {
    assert.deepEqual(Chart.duetMeters(state, role), { left, right });
    assert.deepEqual(Chart.duetMeters(state, role, true), { left: right, right: left });
  }
  for (const [a, b, expected] of [
    [0, 0, false],
    [0, 1, false],
    [1, 0, true],
    [1, 1, false],
    [2, 0, true],
  ]) {
    const downloads = [a, b].map((value, i) => {
      const bytes = new Uint8Array(120);
      bytes[9] = value;
      return { name: `appearance-${i}.bin`, bytes };
    });
    assert.equal(Chart.duetOrderFlip({ downloads }), expected);
  }
  assert.equal(Chart.duetOrderFlip(null), false);
  assert.equal(Chart.duetOrderFlip({ downloads: [] }), false);
});

test("normal, TV and duet sentence bars display the current ratio without interpolation", async () => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  try {
    const { Hud } = await server.ssrLoadModule("/packages/hud/src/renderer.ts");
    const hud = new Hud();
    hud.data.lines = [[{ time: 0, role: 3 }]];
    const fills = {};
    let right;
    const stars = {};
    hud.fill = (key, x, y, w, h, value) => {
      fills[key] = value;
    };
    hud.sprite = (key, x, y, w, h) => {
      if (key === "duetRight") right = w;
      if (key === "duetStarLeft" || key === "duetStarRight") stars[key] = h;
      return {};
    };
    hud.label = () => ({});
    try {
      for (const panel of ["normal", "tv", "duet"])
        for (const flip of [false, true]) {
          hud.reset();
          for (const [time, primary, secondary] of [
            [0, 0, 0],
            [0.01, 0.8, 0.6],
            [0.02, 0.2, 0.3],
            [0.03, 1, 1],
            [0.01, 0.4, 0.5],
          ]) {
            right = 0;
            hud.update({
              score: null,
              time,
              duration: 10,
              duet: panel === "duet",
              duetOrderFlip: flip,
              panel: panel === "tv" ? "tv" : "normal",
              playing: true,
              state: { phraseRatio: primary, duetLevel: secondary, energy: 0, duetStars: 0x5014 },
            });
            assert.equal(
              fills[panel === "duet" ? "duetLeft" : panel === "tv" ? "tvFill" : "fill"],
              panel === "duet" && !flip ? secondary : primary,
            );
            if (panel === "duet") {
              assert.equal(right, 118 - Math.floor(118 * (1 - (flip ? secondary : primary))));
              assert.equal(stars.duetStarLeft, 59 - Math.floor(59 * (1 - (flip ? 0.2 : 0.8))));
              assert.equal(stars.duetStarRight, 59 - Math.floor(59 * (1 - (flip ? 0.8 : 0.2))));
            }
          }
        }
    } finally {
      hud.destroy();
    }
  } finally {
    await server.close();
  }
});
