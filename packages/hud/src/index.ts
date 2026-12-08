import type { Container } from "pixi.js";
import type { Player, Replay, Score } from "@srp/core";
import { Hud } from "./renderer.ts";
export { canvasHeightRatio } from "./renderer.ts";
export { exportMaskUrls } from "./assets.ts";
export { fields, display, duetText } from "./settlement-data.ts";
export interface HudFrame {
  score: Score | null;
  time: number;
  duration: number;
  state: Player["state"];
  meterState?: Player["meterState"];
  title?: string;
  artist?: string;
  duet?: boolean;
  duetOrderFlip?: boolean;
  playing?: boolean;
  panel?: "normal" | "tv";
}
export interface PlayerHud {
  container: Container;
  reducedMotion: boolean;
  resize(width: number, height: number, resolution?: number): void;
  reset(): void;
  update(frame: HudFrame): void;
  settlement(replay: Replay, panel?: "normal" | "tv", selected?: number): void;
  destroy(): void;
}
export async function createHud(): Promise<PlayerHud> {
  return Hud.create();
}
