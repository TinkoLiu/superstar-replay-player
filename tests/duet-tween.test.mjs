import { test } from "vitest";
import assert from "node:assert/strict";
import { createServer } from "vite";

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
    hud.fill = (key, x, y, w, h, value) => {
      fills[key] = value;
    };
    hud.sprite = (key, x, y, w) => {
      if (key === "duetRight") right = w;
      return {};
    };
    hud.label = () => ({});
    try {
      for (const panel of ["normal", "tv", "duet"]) {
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
            panel: panel === "tv" ? "tv" : "normal",
            playing: true,
            state: { phraseRatio: primary, duetLevel: secondary },
          });
          assert.equal(
            fills[panel === "duet" ? "duetLeft" : panel === "tv" ? "tvFill" : "fill"],
            primary,
          );
          if (panel === "duet") assert.equal(right, 118 - Math.floor(118 * (1 - secondary)));
        }
      }
    } finally {
      hud.destroy();
    }
  } finally {
    await server.close();
  }
});
