import { Assets, Texture } from "pixi.js";

import bgAUrl from "../assets/bg/bg-a.png";
import bgBUrl from "../assets/bg/bg-b.png";
import bgCUrl from "../assets/bg/bg-c.png";
import bgDUrl from "../assets/bg/bg-d.png";
import bgSnowUrl from "../assets/bg/snow.png";
import stageTopUrl from "../assets/ui/stage-top.png";
import stageMidUrl from "../assets/ui/stage-mid.png";
import stageBezelUrl from "../assets/ui/stage-bezel.png";
import controlPanelBgUrl from "../assets/ui/control-panel-bg.png";
import btnOrbPlayUrl from "../assets/ui/btn-orb-play.png";
import btnRestartUrl from "../assets/ui/btn-restart.png";
import btnPillPlayUrl from "../assets/ui/btn-pill-play.png";
import btnPillPauseUrl from "../assets/ui/btn-pill-pause.png";
import progressFillUrl from "../assets/ui/progress-fill.png";
import btnBgmUrl from "../assets/ui/btn-bgm.png";
import btnSoundOnUrl from "../assets/ui/btn-sound-on.png";
import btnSoundOffUrl from "../assets/ui/btn-sound-off.png";
import btnCloseUrl from "../assets/ui/btn-close.png";
import btnInfoUrl from "../assets/ui/btn-info.png";
import sliderCyanUrl from "../assets/ui/slider-cyan.png";

import cursor0Url from "../assets/mouse/cursor-0.png";
import cursor1Url from "../assets/mouse/cursor-1.png";
import cursor2Url from "../assets/mouse/cursor-2.png";
import cursor3Url from "../assets/mouse/cursor-3.png";
import cursor4Url from "../assets/mouse/cursor-4.png";
import cursor5Url from "../assets/mouse/cursor-5.png";
import cursor6Url from "../assets/mouse/cursor-6.png";
import cursor7Url from "../assets/mouse/cursor-7.png";
import cursorTailUrl from "../assets/mouse/cursortail.png";

export type SpriteFrames4 = readonly [Texture, Texture, Texture, Texture];

export interface UiAssets {
  bgA: Texture;
  bgB: Texture;
  bgC: Texture;
  bgD: Texture;
  bgSnow: Texture;
  stageTop: Texture;
  stageMid: Texture;
  stageBezel: Texture;
  controlPanelBg: Texture;
  progressFill: Texture;
  sliderCyan: Texture;
  btnOrbPlay: SpriteFrames4;
  btnRestart: SpriteFrames4;
  btnPillPlay: SpriteFrames4;
  btnPillPause: SpriteFrames4;
  btnBgm: SpriteFrames4;
  btnSoundOn: SpriteFrames4;
  btnSoundOff: SpriteFrames4;
  btnClose: SpriteFrames4;
  btnInfo: SpriteFrames4;
  cursorArrows: Texture[];
  cursorTail: Texture;
}

/** Slice a 4-state horizontal sprite sheet into isolated textures so bilinear scaling never bleeds neighbor frames. */
function slice4(sheet: Texture): SpriteFrames4 {
  const fw = Math.floor(sheet.width / 4);
  const fh = sheet.height;
  const src = sheet.source.resource as CanvasImageSource;
  return [0, 1, 2, 3].map((i) => {
    const canvas = document.createElement("canvas");
    canvas.width = fw;
    canvas.height = fh;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(src, i * fw, 0, fw, fh, 0, 0, fw, fh);
    return Texture.from(canvas);
  }) as unknown as SpriteFrames4;
}

export async function loadUiAssets(
  onProgress?: (loaded: number, total: number) => void,
): Promise<UiAssets> {
  const urls = [
    bgAUrl,
    bgBUrl,
    bgCUrl,
    bgDUrl,
    bgSnowUrl,
    stageTopUrl,
    stageMidUrl,
    stageBezelUrl,
    controlPanelBgUrl,
    progressFillUrl,
    sliderCyanUrl,
    btnOrbPlayUrl,
    btnRestartUrl,
    btnPillPlayUrl,
    btnPillPauseUrl,
    btnBgmUrl,
    btnSoundOnUrl,
    btnSoundOffUrl,
    btnCloseUrl,
    btnInfoUrl,
    cursor0Url,
    cursor1Url,
    cursor2Url,
    cursor3Url,
    cursor4Url,
    cursor5Url,
    cursor6Url,
    cursor7Url,
    cursorTailUrl,
  ];
  let done = 0;
  onProgress?.(0, urls.length);
  const loaded = await Promise.all(
    urls.map(async (u) => {
      const tex = await Assets.load<Texture>(u);
      done++;
      onProgress?.(done, urls.length);
      return tex;
    }),
  );
  const [
    bgA,
    bgB,
    bgC,
    bgD,
    bgSnow,
    stageTop,
    stageMid,
    stageBezel,
    controlPanelBg,
    progressFill,
    sliderCyan,
    orbPlay,
    restart,
    pillPlay,
    pillPause,
    bgm,
    soundOn,
    soundOff,
    close,
    info,
    c0,
    c1,
    c2,
    c3,
    c4,
    c5,
    c6,
    c7,
    cursorTail,
  ] = loaded;

  return {
    bgA,
    bgB,
    bgC,
    bgD,
    bgSnow,
    stageTop,
    stageMid,
    stageBezel,
    controlPanelBg,
    progressFill,
    sliderCyan,
    btnOrbPlay: slice4(orbPlay),
    btnRestart: slice4(restart),
    btnPillPlay: slice4(pillPlay),
    btnPillPause: slice4(pillPause),
    btnBgm: slice4(bgm),
    btnSoundOn: slice4(soundOn),
    btnSoundOff: slice4(soundOff),
    btnClose: slice4(close),
    btnInfo: slice4(info),
    cursorArrows: [c0, c1, c2, c3, c4, c5, c6, c7],
    cursorTail,
  };
}
