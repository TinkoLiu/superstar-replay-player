import { test } from "vitest";
import assert from "node:assert/strict";
import { createServer } from "vite";

// Load the actual renderer through Vite, including its workspace imports and asset glob.
test("Pixi HUD updates pooled crop geometry and never draws masks as artwork", async () => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  try {
    const { Hud } = await server.ssrLoadModule("/packages/hud/src/renderer.ts");
    const { Texture, TextureSource, Matrix } =
      await import("../packages/hud/node_modules/pixi.js/lib/index.mjs");
    const source = new TextureSource({ width: 1024, height: 576 });
    const hud = new Hud();
    hud.textures.progress = new Texture({ source });
    try {
      for (const width of [3, 496, 993, 124]) {
        hud.begin(261);
        const sprite = hud.sprite("progress", 13, 115, width, 4, [0, 0, width, 4]);
        hud.end();
        assert.equal(
          sprite.bounds.maxX - sprite.bounds.minX,
          width,
          "crop geometry must follow the new frame, not the first few pixels",
        );
        assert.equal(sprite.texture.uvs.x1, width / 1024);
      }
      // A left-facing note cap leaves a negative X scale in its pooled slot.
      hud.begin(261);
      const cap = hud.sprite("progress", 0, 0, 8, 8);
      cap.setFromMatrix(new Matrix(-1, 0, 0, 1, 200, 150));
      hud.end();
      hud.begin(261);
      const core = hud.sprite("progress", 160, 127.5, 80, 45);
      assert.equal(core, cap, "reuse the previously reflected note slot");
      core.updateLocalTransform();
      const center = core.localTransform.apply({
        x: core.texture.width / 2,
        y: core.texture.height / 2,
      });
      assert.equal(center.x, 200, "head core must stay centered on the note head");
      assert.equal(center.y, 150);
      hud.end();
      hud.begin(261);
      hud.sprite("progress", 0, 0, 10, 4);
      hud.sprite("progress", 0, 0, 10, 4).mask = hud.dialMask;
      hud.end();
      // A disappearing fill shifts pooled slots: the old owner is reset AFTER the new owner.
      hud.begin(261);
      hud.sprite("progress", 0, 0, 10, 4).mask = hud.dialMask;
      hud.sprite("progress", 0, 0, 10, 4);
      hud.end();
      for (const mask of [hud.clip, hud.dialMask, hud.noteMask, hud.lyricMask, hud.chorusMask]) {
        assert.equal(mask.includeInBuild, false, "mask must not appear as a solid panel");
      }
      // Exercise every mutable sprite property used by stars, cursors, notes and glyphs.
      for (const matrix of [
        new Matrix(-1, 0, 0, 1, 200, 150),
        new Matrix(1, 0.4, 0, 0.5, 20, 30),
        new Matrix(0.4, 0.8, -1.2, 0.3, 50, 70),
      ]) {
        for (const crop of [null, [24, 12, 16, 8], [8, 0, 32, 16], null]) {
          hud.begin(261);
          const used = hud.sprite("progress", 0, 0, 20, 10, [0, 0, 8, 8]);
          used.setFromMatrix(matrix);
          used.anchor.set(1, 0.5);
          used.alpha = 0.2;
          used.tint = 0xff0000;
          used.blendMode = "add";
          used.mask = hud.noteMask;
          hud.end();
          hud.begin(261);
          hud.end(); // slot temporarily disappears from the viewport
          assert.equal(used.visible, false);
          hud.begin(261);
          const reused = hud.sprite("progress", 160, 120, 80, 40, crop);
          hud.end();
          reused.updateLocalTransform();
          for (const [u, v] of [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ]) {
            const p = reused.localTransform.apply({
              x: u * reused.texture.width,
              y: v * reused.texture.height,
            });
            assert.ok(Math.abs(p.x - (160 + u * 80)) < 1e-8);
            assert.ok(Math.abs(p.y - (120 + v * 40)) < 1e-8);
          }
          assert.equal(reused.visible, true);
          assert.equal(reused.alpha, 1);
          assert.equal(reused.tint, 0xffffff);
          assert.equal(reused.blendMode, "normal");
          assert.equal(reused.mask, undefined);
          assert.equal(reused.anchor.x, 0);
          assert.equal(reused.anchor.y, 0);
          assert.equal(reused.texture.frame.x, crop?.[0] ?? 0);
          assert.equal(reused.texture.frame.y, crop?.[1] ?? 0);
          assert.equal(reused.texture.width, crop?.[2] ?? 1024);
          assert.equal(hud.noteMask.includeInBuild, false);
        }
      }
    } finally {
      hud.destroy();
      source.destroy();
    }
  } finally {
    await server.close();
  }
});

test("stars match Canvas rotation and head cores stay fixed", async () => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  const { Assets, Texture, TextureSource } =
    await import("../packages/hud/node_modules/pixi.js/lib/index.mjs");
  const load = Assets.load,
    sources = [];
  let hud;
  try {
    const { Hud } = await server.ssrLoadModule("/packages/hud/src/renderer.ts");
    Assets.load = async () => {
      const source = new TextureSource({ width: 1024, height: 576 });
      sources.push(source);
      return new Texture({ source });
    };
    hud = await Hud.create();
    for (const key of [
      "star",
      "headCore",
      "left",
      "middle",
      "right",
      "duetBlue",
      "duetPink",
      "duetYellow",
    ])
      assert.equal(hud.textures[key].source.scaleMode, "nearest", key);
    // Geometry-only fixture: no browser text rasterization.
    hud.label = () => ({});
    const seen = {},
      sprite = hud.sprite.bind(hud);
    hud.sprite = (...args) => (seen[args[0]] = sprite(...args));
    const close = (actual, expected) =>
      assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
    for (const duet of [false, true]) {
      const score = {
        notes: [{ start: 1, end: 12, pitch: 60, track: 0 }],
        events: [],
        ...(duet ? { duetRoles: [1] } : {}),
      };
      for (const reducedMotion of [false, true])
        for (const time of [0, 1, 3, 7, 1]) {
          hud.reducedMotion = reducedMotion;
          hud.update({ score, time, duration: 12, state: null, duet });
          const star = seen.star,
            core = seen.headCore,
            k = duet ? 0.5 : 1;
          star.updateLocalTransform();
          core.updateLocalTransform();
          const angle = reducedMotion ? 0 : time * 0.3;
          // Original Canvas translate * scale(1024,576) * rotate, at all four corners.
          for (const [u, v] of [
            [-0.5, -0.5],
            [0.5, -0.5],
            [0.5, 0.5],
            [-0.5, 0.5],
          ]) {
            const point = star.localTransform.apply({
              x: u * star.texture.width,
              y: v * star.texture.height,
            });
            close(
              point.x - star.x,
              1024 * k * ((Math.cos(angle) * u * 87.5) / 1024 - (Math.sin(angle) * v * 65) / 768),
            );
            close(
              point.y - star.y,
              576 * k * ((Math.sin(angle) * u * 87.5) / 1024 + (Math.cos(angle) * v * 65) / 768),
            );
          }
          close(core.width, 80 * k);
          close(core.height, 45 * k);
          close(core.x + core.width / 2, star.x);
          close(core.y + core.height / 2, star.y);
          close(core.localTransform.b, 0);
          close(core.localTransform.c, 0);
          assert.equal(core.alpha, 1);
          assert.equal(core.blendMode, "add");
          assert.equal(hud.scene.getChildIndex(core), hud.scene.getChildIndex(star) + 1);
          assert.ok(
            hud.scene.getChildIndex(seen[duet ? "duetYellow" : "left"]) >
              hud.scene.getChildIndex(core),
          );
        }
    }
  } finally {
    Assets.load = load;
    hud?.destroy();
    sources.forEach((source) => source.destroy());
    await server.close();
  }
});
