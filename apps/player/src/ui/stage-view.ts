import { Container, Graphics, Sprite, Text } from "pixi.js";
import { Chart } from "@srp/core";
import { createHud, type PlayerHud } from "@srp/hud";
import type { PlayerController } from "../controller";
import type { UiAssets } from "./assets";
import { BarSlider, SpriteButton, TextButton, Tooltip, UI_FONT } from "./widgets";

export const STAGE_WIDTH = 844;
/** Compress upper stage by lowering this single constant (360px keeps 2-player/PK & duet settlement complete). */
export const STAGE_SCREEN_HEIGHT = 360;
export const STAGE_BEZEL_HEIGHT = 46;
export const STAGE_TOTAL_HEIGHT = STAGE_SCREEN_HEIGHT + STAGE_BEZEL_HEIGHT - 6;

// Inner HUD area inset inside the 5px metallic border (x=0..4, x=838..843, y=0..4) with a 2px black gap
const SCREEN_X = 7;
const SCREEN_Y = 7;
const SCREEN_W = STAGE_WIDTH - 14;
const SCREEN_H = STAGE_SCREEN_HEIGHT - 9;

export class StageView extends Container {
  private readonly ctrl: PlayerController;
  private readonly assets: UiAssets;

  private readonly hudHost = new Container();
  private hud: PlayerHud | null = null;
  private hudReady = false;
  private hudResolution = 2;
  private lastHudRevision = -1;

  private readonly standby = new Container();
  private readonly standbyHint: Text;
  private readonly errorOverlay = new Container();
  private readonly errorMessage: Text;
  private readonly errorDismissBtn: TextButton;

  private readonly progressSlider: BarSlider;
  private readonly btnRestart: SpriteButton;
  private readonly btnOrb: SpriteButton;
  private readonly btnPillToggle: SpriteButton;
  private readonly btnBgm: SpriteButton;
  private readonly btnSound: SpriteButton;
  private readonly btnClose: SpriteButton;
  private readonly tooltip = new Tooltip();
  private activeTooltip: { getText: () => string; cx: number; topY: number } | null = null;

  constructor(ctrl: PlayerController, assets: UiAssets, onOpenFile: () => void) {
    super();
    this.ctrl = ctrl;
    this.assets = assets;

    // 1. Native client metallic frame + baked translucent backdrop (MUST be behind HUD & standby)
    const topBar = new Sprite(assets.stageTop);
    const midBorders = new Sprite(assets.stageMid);
    midBorders.y = 12;
    midBorders.width = STAGE_WIDTH;
    midBorders.height = STAGE_SCREEN_HEIGHT - 12;
    this.addChild(topBar, midBorders);

    // 2. HUD host (clipped to inner screen, rendered above frame backdrop)
    const hudMask = new Graphics().rect(SCREEN_X, SCREEN_Y, SCREEN_W, SCREEN_H).fill(0xffffff);
    this.hudHost.position.set(SCREEN_X, SCREEN_Y);
    this.hudHost.mask = hudMask;
    this.addChild(this.hudHost, hudMask);

    // 3. Standby overlay (visible when no replay loaded)
    const standbyTitle = new Text({
      text: "巨星 SRP 录像播放器",
      style: { fontFamily: UI_FONT, fontSize: 18, fontWeight: "700", fill: 0xdff0ff },
    });
    standbyTitle.anchor.set(0.5);
    standbyTitle.position.set(STAGE_WIDTH / 2, SCREEN_H / 2 - 16);

    this.standbyHint = new Text({
      text: "请打开或拖入一个录像文件",
      style: { fontFamily: UI_FONT, fontSize: 13, fill: 0x99b8dc },
    });
    this.standbyHint.anchor.set(0.5);
    this.standbyHint.position.set(STAGE_WIDTH / 2, SCREEN_H / 2 + 14);

    this.standby.addChild(standbyTitle, this.standbyHint);
    this.addChild(this.standby);

    // 3.5 Full-stage error overlay (occupies upper screen when a load/play/BGM error occurs)
    const errBackdrop = new Graphics()
      .rect(SCREEN_X, SCREEN_Y, SCREEN_W, SCREEN_H)
      .fill({ color: 0x090d18, alpha: 0.92 })
      .roundRect(SCREEN_X + 24, SCREEN_Y + 24, SCREEN_W - 48, SCREEN_H - 48, 8)
      .fill({ color: 0x1a101b, alpha: 0.94 })
      .stroke({ color: 0xe06c75, width: 1.5, alpha: 0.8 });
    const errTitle = new Text({
      text: "发生错误",
      style: { fontFamily: UI_FONT, fontSize: 16, fontWeight: "700", fill: 0xff9aa8 },
    });
    errTitle.anchor.set(0.5, 0);
    errTitle.position.set(STAGE_WIDTH / 2, SCREEN_Y + 46);

    this.errorMessage = new Text({
      text: "",
      style: {
        fontFamily: UI_FONT,
        fontSize: 13,
        lineHeight: 21,
        fill: 0xf5d6dc,
        wordWrap: true,
        wordWrapWidth: SCREEN_W - 104,
        breakWords: true,
        align: "center",
      },
    });
    this.errorMessage.anchor.set(0.5, 0);
    this.errorMessage.position.set(STAGE_WIDTH / 2, SCREEN_Y + 84);

    this.errorDismissBtn = new TextButton(
      {
        width: 96,
        height: 28,
        label: "关闭",
        fontSize: 12,
        fill: 0x5c2433,
        hoverFill: 0x7a3044,
        activeFill: 0x451a26,
        border: 0xd97385,
      },
      () => this.ctrl.dismissError(),
    );
    this.errorDismissBtn.position.set(Math.round((STAGE_WIDTH - 96) / 2), SCREEN_Y + SCREEN_H - 68);
    this.errorOverlay.addChild(errBackdrop, errTitle, this.errorMessage, this.errorDismissBtn);
    this.errorOverlay.visible = false;
    this.addChild(this.errorOverlay);

    // 4. Native client bottom metallic bezel (844x46, orb outer ring x=393..440 cx=416.5, pill cy=24.5)
    const bezel = new Container();
    bezel.y = STAGE_SCREEN_HEIGHT - 6;
    bezel.addChild(new Sprite(assets.stageBezel));

    this.progressSlider = new BarSlider({
      width: 276,
      height: 9,
      fillTexture: assets.progressFill,
      showThumb: true,
      onChange: (r) => {
        if (this.ctrl.duration > 0) void this.ctrl.seek(r * this.ctrl.duration);
      },
    });
    this.progressSlider.position.set(11, 18);

    // Exact pixel alignment from stage-bezel.png: groove y=11..33 (23px), orb ring x=393..440 y=0..44
    this.btnRestart = new SpriteButton(assets.btnRestart, () => void this.ctrl.seek(0));
    this.btnRestart.position.set(364, 11);

    this.btnPillToggle = new SpriteButton(assets.btnPillPlay, () => void this.ctrl.togglePlay());
    this.btnPillToggle.position.set(437, 11);

    // Center orb opens .srp replay (matching original client's media-room open button; always enabled)
    this.btnOrb = new SpriteButton(assets.btnOrbPlay, onOpenFile);
    this.btnOrb.position.set(399, 4);

    // Right sockets from stage-bezel.png: double [641..695] (cx=654, 682), socket 3 [699..727] (cx=713), socket 4 [731..759] (cx=745), cy=22.5
    this.btnBgm = new SpriteButton(assets.btnBgm, () => void this.ctrl.toggleBgm());
    this.btnBgm.position.set(642, 10);

    this.btnSound = new SpriteButton(assets.btnSoundOn, () => this.ctrl.toggleMasterMute());
    this.btnSound.position.set(670, 10);

    this.btnClose = new SpriteButton(assets.btnClose, () => this.ctrl.closeReplay());
    this.btnClose.scale.set(25 / 27);
    this.btnClose.position.set(700, 10);

    const btnGithub = new SpriteButton(assets.btnInfo, () => {
      window.open("https://github.com/TinkoLiu/superstar-replay-player", "_blank", "noopener");
    });
    btnGithub.scale.set(25 / 27);
    btnGithub.position.set(732, 10);

    // Lift the circular metallic orb ring above the flanking pill buttons so their tips tuck cleanly underneath
    const orbRing = new Sprite(assets.stageBezel);
    const orbRingMask = new Graphics().ellipse(416.5, 22, 23.5, 22.5).fill(0xffffff);
    orbRing.mask = orbRingMask;
    orbRing.eventMode = "none";

    const bindTip = (target: Container, cx: number, topY: number, getText: () => string) => {
      const entry = { getText, cx, topY };
      target.on("pointerover", () => {
        this.activeTooltip = entry;
        this.tooltip.show(getText(), cx, topY, STAGE_WIDTH);
      });
      target.on("pointerout", () => {
        if (this.activeTooltip === entry) {
          this.activeTooltip = null;
          this.tooltip.hide();
        }
      });
    };

    bindTip(this.btnRestart, 380, 11, () => "回到开头");
    bindTip(this.btnOrb, 417, 4, () => "打开录像 (.srp)");
    bindTip(this.btnPillToggle, 453, 11, () => (this.ctrl.playing ? "暂停" : "播放"));
    bindTip(this.btnBgm, 654, 10, () =>
      this.ctrl.playing ? "播放录像时已暂停 BGM" : this.ctrl.bgmPlaying ? "关闭大厅 BGM" : "开启大厅 BGM",
    );
    bindTip(this.btnSound, 682, 10, () => (this.ctrl.masterMuted ? "取消静音" : "全部静音"));
    bindTip(this.btnClose, 713, 10, () => "关闭当前录像");
    bindTip(btnGithub, 745, 10, () => "项目主页 (GitHub)");

    bezel.addChild(
      this.progressSlider,
      this.btnRestart,
      this.btnPillToggle,
      orbRing,
      orbRingMask,
      this.btnOrb,
      this.btnBgm,
      this.btnSound,
      this.btnClose,
      btnGithub,
      this.tooltip,
    );
    this.addChild(bezel);

    void this.initHud();
    this.syncState();
  }

  private async initHud(): Promise<void> {
    try {
      const hud = await createHud();
      if (this.destroyed) {
        hud.destroy();
        return;
      }
      this.hud = hud;
      this.hudReady = true;
      hud.resize(SCREEN_W, SCREEN_H, this.hudResolution);
      this.hudHost.addChild(hud.container);
      this.lastHudRevision = -1;
      this.syncHudReplay();
      this.updatePlayback();
    } catch (e) {
      this.ctrl.setHudError(e instanceof Error ? e.message : String(e));
    }
  }

  setHudResolution(resolution: number): void {
    const next = Math.max(1, Math.min(4, resolution));
    if (Math.abs(next - this.hudResolution) < 0.05) return;
    this.hudResolution = next;
    if (this.hud && this.hudReady) {
      this.hud.resize(SCREEN_W, SCREEN_H, next);
      this.lastHudRevision = -1;
      this.syncHudReplay();
      this.updatePlayback();
    }
  }

  private syncHudReplay(): void {
    if (!this.hud || !this.hudReady) return;
    if (this.lastHudRevision === this.ctrl.revision) return;
    this.lastHudRevision = this.ctrl.revision;

    if (!this.ctrl.replay) {
      this.hud.reset();
      this.hud.container.visible = false;
      return;
    }

    this.hud.container.visible = true;
    try {
      if (this.ctrl.settlement) {
        this.hud.settlement(this.ctrl.replay, "normal", this.ctrl.selected);
      } else {
        this.hud.reset();
      }
      this.ctrl.setHudError("");
    } catch (e) {
      this.ctrl.setHudError(e instanceof Error ? e.message : String(e));
    }
  }

  syncState(): void {
    const hasReplay = Boolean(this.ctrl.replay);
    const problem = this.ctrl.problem;
    this.errorOverlay.visible = Boolean(problem);
    if (problem) {
      this.errorMessage.text = problem;
    }

    this.standby.visible = !hasReplay && !problem;
    if (!hasReplay) {
      this.standbyHint.text = this.ctrl.loading ? "正在解析录像…" : "请打开或拖入一个录像文件";
    }

    this.progressSlider.setDisabled(!hasReplay);
    this.btnRestart.setDisabled(!hasReplay);
    this.btnPillToggle.setDisabled(!hasReplay);
    this.btnPillToggle.setFrames(
      this.ctrl.playing ? this.assets.btnPillPause : this.assets.btnPillPlay,
    );
    this.btnBgm.setDisabled(this.ctrl.playing);
    this.btnBgm.setNormalFrame(this.ctrl.bgmPlaying ? 0 : 3);
    this.btnSound.setFrames(
      this.ctrl.masterMuted ? this.assets.btnSoundOff : this.assets.btnSoundOn,
    );
    this.btnClose.setDisabled(
      !hasReplay && !this.ctrl.loading && !this.ctrl.error && !this.ctrl.hudError,
    );

    this.syncHudReplay();
    this.updatePlayback();
    if (this.activeTooltip) {
      this.tooltip.show(
        this.activeTooltip.getText(),
        this.activeTooltip.cx,
        this.activeTooltip.topY,
        STAGE_WIDTH,
      );
    }
  }

  /** Called every ticker frame for smooth progress bar and HUD pitch/lyrics. */
  updatePlayback(): void {
    const dur = this.ctrl.duration;
    const t = this.ctrl.time;
    const ratio = dur > 0 ? Math.min(1, Math.max(0, t / dur)) : 0;
    this.progressSlider.setValue(ratio);

    if (this.hud && this.hudReady && this.ctrl.replay && !this.ctrl.settlement) {
      const r = this.ctrl.replay;
      const meta = r.metadata;
      this.hud.update({
        score: this.ctrl.player.score,
        time: t,
        duration: dur,
        state: this.ctrl.player.state,
        meterState: this.ctrl.player.meterState,
        title: meta.titles[this.ctrl.selected] || "",
        artist: meta.credits[this.ctrl.selected] ?? "",
        duet: this.ctrl.duet,
        duetOrderFlip: Chart.duetOrderFlip(r),
        playing: this.ctrl.playing,
        panel: "normal",
      });
    }
  }

  override destroy(): void {
    this.hud?.destroy();
    this.hud = null;
    super.destroy({ children: true });
  }
}
