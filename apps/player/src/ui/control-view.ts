import { Container, Graphics, Rectangle, Sprite, Text, Texture } from "pixi.js";
import { formatClock, laneDisplayName, type PlayerController, type SongItem } from "../controller";
import type { UiAssets } from "./assets";
import { BarSlider, MONO_FONT, TextButton, Tooltip, UI_FONT } from "./widgets";

export const CONTROL_WIDTH = 972;
export const CONTROL_HEIGHT = 233;

// 2 : 4 : 4 column split inset slightly from bottom pill caps (x=18..941, 923px)
const COL1_X = 18;
const COL1_W = 180;
const COL2_X = 210;
const COL3_X = 582;
const BODY_Y = 14;
const BODY_H = 174;

const SONG_AREA_Y = BODY_Y + 24;
const SONG_AREA_H = BODY_H - 24;
const SONG_CARD_GAP = 8;
const SONG_CARD_H = Math.floor((SONG_AREA_H - SONG_CARD_GAP) / 2);

class SongCard extends Container {
  private readonly bg = new Graphics();
  private hovered = false;
  private pressed = false;
  private readonly selected: boolean;

  constructor(song: SongItem, width: number, height: number, selected: boolean, onClick: () => void) {
    super();
    this.selected = selected;
    this.addChild(this.bg);

    const num = String(song.index + 1).padStart(2, "0");
    const title = new Text({
      text: `${num}  ${song.title}`,
      style: {
        fontFamily: UI_FONT,
        fontSize: 12,
        fontWeight: "700",
        fill: selected ? 0xffffff : 0xdaf0ff,
        wordWrap: true,
        wordWrapWidth: width - 16,
      },
    });
    title.position.set(8, 7);

    const singer = new Text({
      text: song.singer,
      style: {
        fontFamily: UI_FONT,
        fontSize: 11,
        fill: selected ? 0xcce8ff : 0x8eb3dc,
      },
    });
    singer.position.set(8, height - (song.noAudio ? 34 : 22));

    this.addChild(title, singer);

    if (song.noAudio) {
      const badge = new Text({
        text: "无音频",
        style: { fontFamily: UI_FONT, fontSize: 10, fontWeight: "600", fill: 0xffcf96 },
      });
      badge.position.set(8, height - 18);
      this.addChild(badge);
    }

    // Clip text inside card bounds cleanly
    const mask = new Graphics().roundRect(0, 0, width, height, 6).fill(0xffffff);
    this.addChild(mask);
    title.mask = mask;
    singer.mask = mask;

    this.hitArea = new Rectangle(0, 0, width, height);
    this.eventMode = "static";
    this.cursor = "pointer";

    this.on("pointerover", () => {
      this.hovered = true;
      this.redraw(width, height);
    });
    this.on("pointerout", () => {
      this.hovered = false;
      this.pressed = false;
      this.redraw(width, height);
    });
    this.on("pointerdown", () => {
      this.pressed = true;
      this.redraw(width, height);
    });
    this.on("pointerup", () => {
      const fire = this.pressed;
      this.pressed = false;
      this.redraw(width, height);
      if (fire) onClick();
    });
    this.on("pointerupoutside", () => {
      this.pressed = false;
      this.redraw(width, height);
    });
    this.redraw(width, height);
  }

  private redraw(width: number, height: number): void {
    const fill = this.pressed
      ? 0x1b5080
      : this.selected
        ? 0x1d588c
        : this.hovered
          ? 0x183461
          : 0x0e1e38;
    const border = this.selected || this.hovered ? 0x7fd0ff : 0x355887;
    this.bg
      .clear()
      .roundRect(0, 0, width, height, 6)
      .fill({ color: fill, alpha: 0.92 })
      .stroke({ color: border, width: 1, alpha: 0.9 });
  }
}

/**
 * Slices the baked glossy bottom-right pill directly from control-panel-bg.png
 * and flips it vertically (scale.y = -1) for an authentic depressed/active state.
 */
class FlippablePillButton extends Container {
  private readonly sprite: Sprite;
  private readonly textObj: Text;
  private disabled = false;
  private active = false;
  private hovered = false;
  private pressed = false;

  constructor(panelTexture: Texture, x: number, y: number, w: number, h: number, text: string, onClick: () => void) {
    super();
    const pillTex = new Texture({ source: panelTexture.source, frame: new Rectangle(x, y, w, h) });
    this.sprite = new Sprite(pillTex);
    this.sprite.anchor.set(0.5, 0.5);
    this.sprite.position.set(w / 2, h / 2);

    const pillMask = new Graphics().roundRect(0, 0, w, h, Math.floor(h / 2)).fill(0xffffff);
    this.sprite.mask = pillMask;

    this.textObj = new Text({
      text,
      style: { fontFamily: UI_FONT, fontSize: 12, fontWeight: "700", fill: 0x0d2b57 },
    });
    this.textObj.anchor.set(0.5, 0.5);
    this.textObj.position.set(w / 2, h / 2);

    this.position.set(x, y);
    this.hitArea = new Rectangle(0, 0, w, h);
    this.eventMode = "static";
    this.cursor = "pointer";
    this.addChild(this.sprite, pillMask, this.textObj);

    this.on("pointerover", () => {
      this.hovered = true;
      this.sync();
    });
    this.on("pointerout", () => {
      this.hovered = false;
      this.pressed = false;
      this.sync();
    });
    this.on("pointerdown", () => {
      if (this.disabled) return;
      this.pressed = true;
      this.sync();
    });
    this.on("pointerup", () => {
      if (this.disabled) return;
      const fire = this.pressed;
      this.pressed = false;
      this.sync();
      if (fire) onClick();
    });
    this.on("pointerupoutside", () => {
      this.pressed = false;
      this.sync();
    });
    this.sync();
  }

  setLabel(text: string): void {
    if (this.textObj.text !== text) this.textObj.text = text;
  }

  setActive(active: boolean): void {
    if (this.active !== active) {
      this.active = active;
      this.sync();
    }
  }

  setDisabled(disabled: boolean): void {
    if (this.disabled !== disabled) {
      this.disabled = disabled;
      this.cursor = disabled ? "default" : "pointer";
      if (disabled) this.pressed = false;
      this.sync();
    }
  }

  private sync(): void {
    const depressed = !this.disabled && (this.pressed || this.active);
    this.sprite.scale.y = depressed ? -1 : 1;
    this.sprite.tint = this.disabled
      ? 0xc8d2de
      : depressed
        ? 0xc8e4ff
        : this.hovered
          ? 0xe8f6ff
          : 0xffffff;
    this.textObj.y = this.sprite.y;
    this.textObj.alpha = this.disabled ? 0.45 : 1;
  }
}

export class ControlView extends Container {
  private readonly ctrl: PlayerController;
  private readonly assets: UiAssets;

  // Column 1 (20%): Song list (max 2 stacked cards)
  private readonly songListContent = new Container();
  private readonly songEmptyText: Text;

  // Column 2 (40%): Audio volume controls
  private readonly lanesContainer = new Container();
  private readonly lanesEmptyText: Text;
  private laneRows: { laneIndex: number; slider: BarSlider; pct: Text; muteBtn: TextButton }[] = [];
  private readonly presetBalancedBtn: TextButton;
  private readonly presetVocalBtn: TextButton;
  private readonly presetAccBtn: TextButton;

  // Column 3 (40%): Info & audio/video export
  private readonly metaMode: Text;
  private readonly metaVer: Text;
  private readonly metaDur: Text;
  private readonly metaSize: Text;
  private readonly metaPerformer: Text;
  private readonly exportVocalBtn: TextButton;
  private readonly exportMixedBtn: TextButton;
  private readonly exportVideoBtn: TextButton;

  // Bottom baked pill overlays
  private readonly clockText: Text;
  private readonly fileText: Text;
  private readonly statusText: Text;
  private readonly settlementBtn: FlippablePillButton;

  private lastSongSig = "";
  private lastLaneSig = "";
  private lastClockStr = "";

  constructor(ctrl: PlayerController, assets: UiAssets) {
    super();
    this.ctrl = ctrl;
    this.assets = assets;

    // Native client lower window texture (972x233)
    this.addChild(new Sprite(assets.controlPanelBg));

    // Vertical column dividers (2 : 4 : 4)
    const dividers = new Graphics();
    dividers
      .moveTo(COL2_X - 6, BODY_Y + 2)
      .lineTo(COL2_X - 6, BODY_Y + BODY_H - 2)
      .moveTo(COL3_X - 6, BODY_Y + 2)
      .lineTo(COL3_X - 6, BODY_Y + BODY_H - 2)
      .stroke({ color: 0x6ca4e8, width: 1, alpha: 0.25 });
    this.addChild(dividers);

    // ===== Column 1 (20%): 曲目列表 =====
    this.addChild(this.makeHeader("曲目列表", COL1_X, BODY_Y));

    this.songListContent.position.set(COL1_X, SONG_AREA_Y);
    this.addChild(this.songListContent);

    this.songEmptyText = new Text({
      text: "尚未加载录像",
      style: { fontFamily: UI_FONT, fontSize: 12, fill: 0x799ac2 },
    });
    this.songEmptyText.position.set(COL1_X + 4, SONG_AREA_Y + 12);
    this.addChild(this.songEmptyText);

    // ===== Column 2 (40%): 音量控制 =====
    this.addChild(this.makeHeader("音量控制", COL2_X, BODY_Y));

    this.lanesContainer.position.set(COL2_X, BODY_Y + 28);
    this.addChild(this.lanesContainer);

    this.lanesEmptyText = new Text({
      text: "加载录像后显示音轨音量",
      style: { fontFamily: UI_FONT, fontSize: 12, fill: 0x799ac2 },
    });
    this.lanesEmptyText.position.set(COL2_X + 2, BODY_Y + 34);
    this.addChild(this.lanesEmptyText);

    // Volume preset row pinned to bottom of Column 2 (aligned with Column 3 export row)
    const presetY = BODY_Y + BODY_H - 28;
    this.presetBalancedBtn = new TextButton(
      { width: 112, height: 28, label: "默认均衡", fontSize: 12 },
      () => this.ctrl.applyVolumePreset("balanced"),
    );
    this.presetBalancedBtn.position.set(COL2_X, presetY);

    this.presetVocalBtn = new TextButton(
      { width: 112, height: 28, label: "纯人声", fontSize: 12 },
      () => this.ctrl.applyVolumePreset("vocal"),
    );
    this.presetVocalBtn.position.set(COL2_X + 120, presetY);

    this.presetAccBtn = new TextButton(
      { width: 112, height: 28, label: "纯伴奏", fontSize: 12 },
      () => this.ctrl.applyVolumePreset("accompaniment"),
    );
    this.presetAccBtn.position.set(COL2_X + 240, presetY);

    this.addChild(this.presetBalancedBtn, this.presetVocalBtn, this.presetAccBtn);

    // ===== Column 3 (40%): 录像信息与导出 =====
    this.addChild(this.makeHeader("录像信息与导出", COL3_X, BODY_Y));

    const metaY = BODY_Y + 26;
    this.metaMode = this.makeMetaPair("模式", COL3_X, metaY);
    this.metaVer = this.makeMetaPair("版本", COL3_X + 180, metaY);
    this.metaDur = this.makeMetaPair("时长", COL3_X, metaY + 24);
    this.metaSize = this.makeMetaPair("大小", COL3_X + 180, metaY + 24);
    this.metaPerformer = this.makeMetaPair("演唱", COL3_X, metaY + 48);

    // Export row pinned to bottom of Column 3: 导出混音 / 导出纯人声 / 导出视频
    const expY = BODY_Y + BODY_H - 28;
    this.exportMixedBtn = new TextButton(
      { width: 114, height: 28, label: "导出混音", fontSize: 12 },
      () => void this.ctrl.exportWithAccompaniment(),
    );
    this.exportMixedBtn.position.set(COL3_X, expY);

    this.exportVocalBtn = new TextButton(
      { width: 114, height: 28, label: "导出纯人声", fontSize: 12 },
      () => void this.ctrl.exportVocalOnly(),
    );
    this.exportVocalBtn.position.set(COL3_X + 122, expY);

    this.exportVideoBtn = new TextButton(
      { width: 114, height: 28, label: "导出视频", fontSize: 12 },
      () => {},
    );
    this.exportVideoBtn.setDisabled(true);
    this.exportVideoBtn.position.set(COL3_X + 244, expY);

    const videoTip = new Tooltip();
    this.exportVideoBtn.on("pointerover", () => {
      videoTip.show("暂未支持", COL3_X + 244 + 57, expY, CONTROL_WIDTH);
    });
    this.exportVideoBtn.on("pointerout", () => {
      videoTip.hide();
    });

    this.addChild(this.exportMixedBtn, this.exportVocalBtn, this.exportVideoBtn, videoTip);

    // ===== Bottom baked pills (y=201, h=26) =====
    // Bottom-left blue pill: playback clock
    this.clockText = new Text({
      text: "00:00 / 00:00",
      style: { fontFamily: MONO_FONT, fontSize: 11, fontWeight: "700", fill: 0x0d2b57 },
    });
    this.clockText.anchor.set(0.5, 0.5);
    this.clockText.position.set(67, 214);

    // Middle pill left: loaded filename (pill interior y=203..228, visual cy=215.5)
    this.fileText = new Text({
      text: "未加载录像",
      style: { fontFamily: UI_FONT, fontSize: 12, fontWeight: "600", fill: 0x102e59 },
    });
    this.fileText.anchor.set(0, 0.5);
    this.fileText.position.set(148, 215);

    // Middle pill recessed slot (y=205..226 -> visual cy=215, medium-blue #7792b8 bg)
    this.statusText = new Text({
      text: "就绪",
      style: {
        fontFamily: UI_FONT,
        fontSize: 12,
        fontWeight: "500",
        fill: 0xffffff,
        dropShadow: { color: 0x0a1a33, alpha: 0.7, distance: 1, blur: 1, angle: Math.PI / 2 },
      },
    });
    this.statusText.anchor.set(0, 0.5);
    this.statusText.position.set(416, 216);

    // Bottom-right pill (x=794..948, y=201..229): sliced directly from panel & flipped when pressed/active
    this.settlementBtn = new FlippablePillButton(
      assets.controlPanelBg,
      794,
      201,
      155,
      29,
      "查看结算画面",
      () => this.ctrl.toggleSettlement(),
    );

    this.addChild(this.clockText, this.fileText, this.statusText, this.settlementBtn);
    this.syncState();
  }

  private makeHeader(title: string, x: number, y: number): Text {
    const t = new Text({
      text: title,
      style: { fontFamily: UI_FONT, fontSize: 12, fontWeight: "700", fill: 0x8cc8ff },
    });
    t.position.set(x, y);
    return t;
  }

  private makeMetaPair(label: string, x: number, y: number): Text {
    const k = new Text({
      text: label,
      style: { fontFamily: UI_FONT, fontSize: 11, fill: 0x799bc2 },
    });
    k.position.set(x, y);
    const v = new Text({
      text: "—",
      style: { fontFamily: UI_FONT, fontSize: 11, fontWeight: "600", fill: 0xe6f3ff },
    });
    v.position.set(x + 34, y);
    this.addChild(k, v);
    return v;
  }

  private rebuildSongList(): void {
    const songs = this.ctrl.songs;
    const sig = `${this.ctrl.revision}:${this.ctrl.selected}:${songs.length}`;
    if (sig === this.lastSongSig) return;
    this.lastSongSig = sig;

    this.songListContent.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.songEmptyText.visible = songs.length === 0;

    songs.slice(0, 2).forEach((s, idx) => {
      const card = new SongCard(s, COL1_W, SONG_CARD_H, s.index === this.ctrl.selected, () =>
        this.ctrl.selectSong(s.index),
      );
      card.position.set(0, idx * (SONG_CARD_H + SONG_CARD_GAP));
      this.songListContent.addChild(card);
    });
  }

  private syncLanes(): void {
    const lanes = this.ctrl.lanes;
    const hasReplay = Boolean(this.ctrl.replay);
    const structSig = `${this.ctrl.revision}:${this.ctrl.selected}:${hasReplay ? 1 : 0}:${lanes
      .map((l) => l.index)
      .join(",")}`;

    if (structSig !== this.lastLaneSig) {
      this.lastLaneSig = structSig;
      this.lanesContainer.removeChildren().forEach((c) => c.destroy({ children: true }));
      this.laneRows = [];
      this.lanesEmptyText.visible = lanes.length === 0;
      this.lanesEmptyText.text = hasReplay ? "当前曲目无音频轨道" : "加载录像后显示音轨音量";

      lanes.slice(0, 3).forEach((lane, rowIdx) => {
        const y = rowIdx * 42;

        const label = new Text({
          text: laneDisplayName(lane.name, lane.lane),
          style: { fontFamily: UI_FONT, fontSize: 12, fontWeight: "600", fill: 0xd0e7ff },
        });
        label.position.set(0, y);

        const slider = new BarSlider({
          width: 244,
          height: 10,
          fillTexture: this.assets.sliderCyan,
          drawTrack: true,
          showThumb: true,
          onChange: (r) => this.ctrl.setLaneVolume(lane.index, r),
        });
        slider.position.set(0, y + 18);

        const pct = new Text({
          text: "70%",
          style: { fontFamily: MONO_FONT, fontSize: 11, fill: 0x9ac2e8 },
        });
        pct.position.set(254, y + 17);

        const muteBtn = new TextButton(
          { width: 56, height: 20, label: "静音", fontSize: 11 },
          () => this.ctrl.toggleLaneMute(lane.index),
        );
        muteBtn.position.set(296, y + 13);

        this.lanesContainer.addChild(label, slider, pct, muteBtn);
        this.laneRows.push({ laneIndex: lane.index, slider, pct, muteBtn });
      });
    }

    // Update values in-place so dragging never destroys the active BarSlider
    for (const row of this.laneRows) {
      const laneMuted = Boolean(this.ctrl.muted[row.laneIndex]);
      const effectiveMuted = this.ctrl.masterMuted || laneMuted;
      const vol = this.ctrl.volumes[row.laneIndex] ?? 0.7;
      const displayVal = effectiveMuted ? 0 : vol;
      row.slider.setValue(displayVal);
      row.pct.text = `${Math.round(displayVal * 100)}%`;
      row.muteBtn.setLabel(laneMuted ? "已静音" : "静音");
      row.muteBtn.setActive(laneMuted);
    }
  }

  /** Called every ticker frame to keep the bottom-left playback clock live. */
  updatePlayback(): void {
    const clockStr = `${formatClock(this.ctrl.time)} / ${formatClock(this.ctrl.duration)}`;
    if (clockStr !== this.lastClockStr) {
      this.lastClockStr = clockStr;
      this.clockText.text = clockStr;
    }
  }

  syncState(): void {
    this.rebuildSongList();
    this.syncLanes();

    // Metadata
    const r = this.ctrl.replay;
    this.metaMode.text = this.ctrl.modeLabel;
    this.metaVer.text = r ? `v${r.metadata.sourceVersion}` : "—";
    this.metaDur.text = r ? formatClock(this.ctrl.duration) : "—";
    this.metaSize.text = r ? this.formatBytes(r.metadata.size) : "—";
    this.metaPerformer.text = r ? this.truncate(this.ctrl.currentPerformer, 36) : "—";

    // Export & preset buttons
    const lanes = this.ctrl.lanes;
    const vocal = this.ctrl.vocalLane;
    const acc = this.ctrl.accompanimentLane;
    const hasVocal = Boolean(vocal);
    const hasAcc = Boolean(acc);

    const vocalOn = Boolean(vocal && !this.ctrl.muted[vocal.index] && (this.ctrl.volumes[vocal.index] ?? 0) > 0);
    const accOn = Boolean(acc && !this.ctrl.muted[acc.index] && (this.ctrl.volumes[acc.index] ?? 0) > 0);
    const isBalanced =
      lanes.length > 0 &&
      lanes.every((l) => !this.ctrl.muted[l.index] && Math.round((this.ctrl.volumes[l.index] ?? 0.7) * 100) === 70);

    this.presetBalancedBtn.setDisabled(lanes.length === 0);
    this.presetBalancedBtn.setActive(isBalanced);
    this.presetVocalBtn.setDisabled(!hasVocal);
    this.presetVocalBtn.setActive(vocalOn && !accOn);
    this.presetAccBtn.setDisabled(!hasAcc);
    this.presetAccBtn.setActive(accOn && !vocalOn);

    this.exportVocalBtn.setDisabled(!hasVocal || this.ctrl.exporting);
    this.exportMixedBtn.setDisabled(!hasVocal || !hasAcc || this.ctrl.exporting);

    // Bottom status pills
    this.settlementBtn.setDisabled(!r);
    this.settlementBtn.setActive(Boolean(r && this.ctrl.settlement));
    this.settlementBtn.setLabel(this.ctrl.settlement ? "返回演唱画面" : "查看结算画面");

    this.fileText.text = this.ctrl.filename ? this.truncate(this.ctrl.filename, 32) : "未加载录像";
    if (this.ctrl.loading) {
      this.statusText.text = "正在解析录像…";
      this.statusText.style.fill = 0xfff3c4;
    } else if (this.ctrl.exporting) {
      this.statusText.text = `正在编码 MP3… ${this.ctrl.exportProgress}%`;
      this.statusText.style.fill = 0xfff3c4;
    } else if (r) {
      this.statusText.text = this.truncate(`录制：${this.ctrl.recorder} · ${this.ctrl.modeLabel}`, 28);
      this.statusText.style.fill = 0xffffff;
    } else {
      this.statusText.text = "就绪";
      this.statusText.style.fill = 0xeaf4ff;
    }

    this.updatePlayback();
  }

  private formatBytes(bytes: number): string {
    if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(2)} MB`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  private truncate(str: string, maxChars: number): string {
    return str.length > maxChars ? `${str.slice(0, maxChars - 1)}…` : str;
  }
}
