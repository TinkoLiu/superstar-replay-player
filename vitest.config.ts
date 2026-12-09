import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "pixi.js": fileURLToPath(new URL("./packages/hud/node_modules/pixi.js", import.meta.url)),
    },
  },
  test: {
    include: ["tests/*.test.mjs"],
    environment: "node",
  },
});
