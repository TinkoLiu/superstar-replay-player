import { test } from "vitest";
import assert from "node:assert/strict";
import { energyStep } from "../packages/hud/src/energy.ts";
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
test("energy follows the reference 60 Hz rise, fall and absolute endpoint thresholds", () => {
  let up = energyStep(null, 0, 0),
    down = energyStep(null, 1, 0);
  for (let n = 1; n <= 29; n++) {
    up = energyStep(up, 1, 1 / 60);
    down = energyStep(down, 0, 1 / 60);
    near(up.current, n === 29 ? 1 : 1 - 0.85 ** n);
    near(up.fill, Math.min(n * 0.04, up.current));
    near(down.fill, n === 29 ? 0 : 0.85 ** n);
  }
  const middle = energyStep(energyStep(null, 0.4, 0), 0.6, 0.5);
  near(middle.fill, 0.6 - 0.2 * 0.85 ** 30);
  assert.notEqual(middle.fill, 0.6);
  assert.equal(energyStep(up, 0.3, 5, true).fill, 0.3);
});
test("equal elapsed time produces equal energy at 30, 60, 120 Hz and irregular cadence", () => {
  const run = (intervals) =>
    intervals.reduce((s, dt) => energyStep(s, 1, dt), energyStep(null, 0, 0));
  const reference = run(Array(24).fill(1 / 60));
  for (const intervals of [
    Array(12).fill(1 / 30),
    Array(48).fill(1 / 120),
    [0.003, 0.097, 0.14, 0.16],
  ]) {
    const result = run(intervals);
    near(result.fill, reference.fill);
    near(result.current, reference.current);
  }
  const unchanged = energyStep(reference, 0, 0);
  near(unchanged.fill, reference.fill);
});
