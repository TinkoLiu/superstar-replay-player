// Compile-only API regressions; checked by pnpm typecheck, never executed.
import { Chart, SRP, type EventChange, type Replay } from "../packages/core/src/index.ts";
import { createHud, type HudFrame } from "../packages/hud/src/index.ts";

export async function contracts(replay: Replay, frame: HudFrame) {
  const hud = await createHud();
  hud.update(frame);
  hud.settlement(replay, "tv");
  Chart.prepare(replay.scores[0]);
  const parsed: Replay = SRP.parse(new ArrayBuffer(0));
  const pitch: number | undefined = parsed.streams[0]?.records[0]?.pitch;
  const scalar: EventChange = { field: 6, reset: false, value: 50 };
  const pair: EventChange = { field: 18, reset: false, value: [0, 1] };

  // @ts-expect-error Binary parser input is not text.
  SRP.parse("invalid");
  // @ts-expect-error Record fields must not leak untyped values.
  const text: string = replay.streams[0].records[0].pitch;
  // @ts-expect-error Float-pair fields cannot carry scalars.
  const badPair: EventChange = { field: 18, reset: false, value: 1 };
  // @ts-expect-error Energy is a scalar protocol field.
  const badScalar: EventChange = { field: 6, reset: false, value: [0, 1] };
  // @ts-expect-error Panel selection is a finite API, not an arbitrary string.
  hud.update({ ...frame, panel: "unsupported" });
  // @ts-expect-error Frame time is measured in numeric seconds.
  hud.update({ ...frame, time: "1" });
  return { pitch, scalar, pair, text, badPair, badScalar };
}
