import {
  Assets,
  CanvasTextMetrics,
  CanvasSource,
  Container,
  Graphics,
  Matrix,
  Rectangle,
  Sprite,
  Text,
  TextStyle,
  Texture,
  type TextureSource,
} from "pixi.js";
import { Chart, SRP } from "@srp/core";
import type { Replay, Score } from "@srp/core";
import type { HudFrame, PlayerHud } from "./index.ts";
import type { EnergyState } from "./energy.ts";
import type { FieldKey } from "./settlement-data.ts";
import { energyStep } from "./energy.ts";
import { singingFiles, assetUrl } from "./assets.ts";
import {
  atlases,
  countEdge,
  duetImages,
  groupImages,
  duetNumbers,
  rankImage,
  fields,
  tvPercent,
  canvasHeightRatio,
} from "./settlement-data.ts";

type GlyphKey = "completion" | "groupCount";
type TextureKey =
  | keyof typeof singingFiles
  | (typeof atlases)[keyof typeof atlases][0]
  | (typeof duetImages)[number]
  | "complete_sign"
  | "jiesuanmianban"
  | "pkmianban"
  | "jiesuantv"
  | `glyph:${GlyphKey}:${number}`;
type HudTexture = Texture<TextureSource<CanvasImageSource> | CanvasSource>;
type Crop = [x: number, y: number, width: number, height: number];
/** Native Pixi scene; never owns the host's Application, ticker or shared texture sources. */
export class Hud implements PlayerHud {
  container = new Container();
  scene = new Container();
  textures: Partial<Record<TextureKey, HudTexture>> = {};
  crops = new Map<HudTexture["source"], { index: number; pool: HudTexture[] }>();
  glyphs: HudTexture[] = [];
  sprites: Sprite[] = [];
  labels: Text[] = [];
  resolution?: number;
  textContext?: CanvasRenderingContext2D | null;
  lyricStyle = new TextStyle({ fontFamily: "Microsoft YaHei, sans-serif", fontSize: 24 });
  spriteIndex = 0;
  labelIndex = 0;
  data = Chart.prepare(null);
  score: Score | null = null;
  lastTime: number | null = null;
  rapFlashAt: number | null = null;
  poses: ReturnType<typeof Chart.cursorStep>[] = [null, null];
  energy: EnergyState | null = null;
  pulse: ReturnType<typeof Chart.starPulse> | null = null;
  width = 1024;
  height = 261;
  reducedMotion = false;
  clip = new Graphics();
  dialMask = new Graphics();
  noteMask = new Graphics();
  lyricMask = new Graphics();
  chorusMask = new Graphics();
  constructor() {
    this.container.addChild(this.scene, this.clip);
    this.scene.mask = this.clip;
    this.scene.addChild(this.dialMask, this.noteMask, this.lyricMask, this.chorusMask);
  }
  static async create() {
    const hud = new Hud();
    const files: Partial<Record<TextureKey, string>> = { ...singingFiles };
    for (const file of [
      ...new Set(Object.values(atlases).map((a) => a[0])),
      ...duetImages,
      "complete_sign",
      "jiesuanmianban",
      "pkmianban",
      "jiesuantv",
    ] as const)
      files[file] = `settlement/${file}.png`;
    try {
      await Promise.all(
        Object.entries(files).map(async ([key, file]) => {
          const texture = await Assets.load<HudTexture>(assetUrl(file!));
          // Match the PNG baseline's imageSmoothingEnabled=false for note artwork.
          if (
            [
              "star",
              "headCore",
              "left",
              "middle",
              "right",
              "duetBlue",
              "duetPink",
              "duetYellow",
            ].includes(key)
          )
            texture.source.scaleMode = "nearest";
          hud.textures[key as TextureKey] = texture;
        }),
      );
      return hud;
    } catch (error) {
      hud.destroy();
      throw error;
    }
  }
  resize(width: number, height: number, resolution = 1) {
    this.resolution = resolution;
    this.width = width;
    this.height = height;
    this.container.scale.set(width > 0 ? width / 1024 : 0);
  }
  reset() {
    this.lastTime = null;
    this.rapFlashAt = null;
    this.poses = [null, null];
    this.energy = null;
    this.pulse = null;
  }
  sprite(key: TextureKey, x: number, y: number, w: number, h: number, crop: Crop | null = null) {
    const sprite =
      this.sprites[this.spriteIndex] ?? (this.sprites[this.spriteIndex] = new Sprite());
    if (crop) {
      const source = this.textures[key]!.source;
      let entry = this.crops.get(source);
      if (!entry) this.crops.set(source, (entry = { index: 0, pool: [] }));
      let texture = entry.pool[entry.index];
      if (!texture) {
        texture = entry.pool[entry.index] = new Texture({
          source,
          dynamic: true,
          frame: new Rectangle(...crop),
        });
      } else {
        texture.frame.copyFrom(new Rectangle(...crop));
        texture.update();
      }
      entry.index++;
      sprite.texture = texture;
    } else sprite.texture = this.textures[key]!;
    this.spriteIndex++;
    sprite.visible = true;
    sprite.mask = null;
    sprite.anchor.set(0);
    sprite.skew.set(0);
    sprite.rotation = 0;
    // Width/height setters preserve scale signs left by reflected note caps.
    sprite.scale.set(1);
    sprite.position.set(x, y);
    sprite.width = w;
    sprite.height = h;
    sprite.alpha = 1;
    sprite.tint = 0xffffff;
    sprite.blendMode = "normal";
    this.scene.addChild(sprite);
    return sprite;
  }
  label(
    text: string | number,
    x: number,
    y: number,
    size = 16,
    color = 0xffffff,
    anchor = 0,
    baseline: CanvasTextBaseline = "top",
    fontFamily = "Microsoft YaHei, sans-serif",
    maxWidth = Infinity,
  ) {
    const label =
      this.labels[this.labelIndex] ??
      (this.labels[this.labelIndex] = new Text({
        style: { fontFamily: "Microsoft YaHei, sans-serif" },
      }));
    this.labelIndex++;
    label.text = String(text);
    label.style.fontSize = size;
    label.style.fill = color;
    label.style.fontFamily = fontFamily;
    label.style.textBaseline = "alphabetic";
    label.resolution = ((this.resolution ?? 1) * this.width * this.scene.scale.y) / 1024;
    label.scale.set(1);
    const metrics = CanvasTextMetrics.measureText(label.text, label.style);
    // Match Canvas baselines using the browser's font metrics, not a guessed font-size offset.
    const context = (this.textContext ??= document.createElement("canvas").getContext("2d"))!;
    context.font = `${size}px ${fontFamily}`;
    context.textBaseline = "alphabetic";
    const ascent = context.measureText(label.text).actualBoundingBoxAscent;
    context.textBaseline = baseline;
    const baselineShift = ascent - context.measureText(label.text).actualBoundingBoxAscent;
    const pixiBaseline =
      metrics.fontProperties.ascent +
      Math.max(0, (metrics.lineHeight - metrics.fontProperties.fontSize) / 2);
    label.position.set(x, y + baselineShift - pixiBaseline);
    if (Number.isFinite(maxWidth) && metrics.width > maxWidth)
      label.scale.x = maxWidth / metrics.width;
    label.anchor.set(anchor, 0);
    label.visible = true;
    label.mask = null;
    this.scene.addChild(label);
    return label;
  }
  begin(height: number) {
    this.spriteIndex = 0;
    this.labelIndex = 0;
    for (const entry of this.crops.values()) entry.index = 0;
    this.scene.position.set(0, 0);
    this.scene.scale.set(1);
    this.clip.clear().rect(0, 0, 1024, height).fill(0xffffff);
    this.dialMask.clear();
  }
  end() {
    for (let i = this.spriteIndex; i < this.sprites.length; i++) this.sprites[i].visible = false;
    for (let i = this.labelIndex; i < this.labels.length; i++) this.labels[i].visible = false;
    // Reassigning a pooled sprite's mask restores includeInBuild, even for a shared mask.
    for (const mask of [this.clip, this.dialMask, this.noteMask, this.lyricMask, this.chorusMask]) {
      mask.includeInBuild = false;
      mask.measurable = false;
    }
  }
  fill(key: TextureKey, x: number, y: number, w: number, h: number, value: number) {
    const visible = Math.floor(w * Math.max(0, Math.min(1, value)));
    if (visible > 0) return this.sprite(key, x, y, visible, h, [0, 0, visible, h]);
  }
  update({
    score,
    time,
    state,
    meterState = state,
    duration,
    title = "",
    artist = "",
    duet = false,
    duetOrderFlip = false,
    playing = false,
    panel = "normal",
  }: HudFrame) {
    if (this.width <= 0 || this.height <= 0) return;
    if (score !== this.score) {
      this.score = score;
      this.data = Chart.prepare(score);
      this.reset();
    }
    const data = this.data,
      height = (this.height * 1024) / this.width,
      inset = height - 253;
    this.begin(height);
    this.scene.y = inset;
    const discontinuous =
      this.lastTime === null || time < this.lastTime || time - this.lastTime > 0.25;
    const dt = discontinuous ? 1 / 60 : time - this.lastTime!;
    this.lastTime = time;
    this.pulse = Chart.starPulse(data.beats, time, this.pulse);
    state = Chart.settleFinalSentence(state, time, data.finalSentenceEnd);
    const role = Chart.lineAt(data, time)?.[0]?.role ?? 0;
    const values = Chart.meters(
      Chart.settleFinalSentence(meterState, time, data.finalSentenceEnd),
      time,
      duration,
    );
    this.energy = energyStep(
      this.energy,
      values.energy,
      dt,
      discontinuous || !playing || this.reducedMotion,
    );
    values.energy = this.energy.fill;
    if (duet) {
      this.sprite("duetFrame", 0, -11, 1024, 132, [0, 312, 1024, 132]);
      const bars = Chart.duetMeters(
        data.finalSentenceEnd !== null && time >= data.finalSentenceEnd ? null : meterState,
        role,
        duetOrderFlip,
      );
      // 0x557490: slots 93 (blue) and 94 (pink) swap left/right with +832.
      const leftBar = duetOrderFlip ? "duetRight" : "duetLeft",
        rightBar = duetOrderFlip ? "duetLeft" : "duetRight";
      this.fill(leftBar, 54, 84, 118, 19, bars.left);
      const cut = Math.floor(118 * (1 - bars.right));
      if (cut < 118) this.sprite(rightBar, 852 + cut, 70, 118 - cut, 19, [cut, 0, 118 - cut, 19]);
      for (const [i, key, x, y] of [
        [0, "duetStarLeft", 42, 21],
        [1, "duetStarRight", 919, 8],
      ] as const) {
        // 0x55CE50: high byte belongs to role 1, whose widget is left unless sorted right.
        const source = duetOrderFlip ? i : 1 - i,
          stage = ((meterState?.energy ?? 0) >> (2 * source)) & 3;
        const v =
          stage === 3
            ? 1
            : Math.max(
                0,
                Math.min(1, (((meterState?.duetStars ?? 0) >> (8 * source)) & 255) / 100),
              );
        const cut = Math.floor(59 * (1 - v));
        if (cut < 59) this.sprite(key, x, y + cut, 61, 59 - cut, [0, cut, 61, 59 - cut]);
        this.sprite(
          i ? "duetStarHighlightRight" : "duetStarHighlightLeft",
          i ? 917 : 40,
          i ? 5 : 20,
          66,
          64,
        );
      }
    } else if (panel === "tv") {
      this.sprite("tvBase", 0, -323, 1024, 576);
      this.sprite("tvOverlay", 0, -323, 1024, 576);
      this.fill("tvFill", 146, 68, 310, 27, values.phrase);
      this.sprite("tvFrame", 146, 68, 310, 27);
    } else {
      this.sprite("frame", 0, -323, 1024, 576);
      const points = Chart.dialSweep(values.energy);
      if (points.length) {
        this.dialMask.poly(points.flat()).fill(0xffffff);
        this.sprite("dial", 8, -3, 140, 70).mask = this.dialMask;
      }
      this.sprite("shell", 6, -2, 144, 73);
      this.fill("fill", 43, 95, 185, 16, values.phrase);
      this.fill("highlight", 44, 96, 183, 10, values.phrase);
    }
    const progress = Chart.progressBounds(panel, duet),
      sourceWidth = Math.floor(993 * values.song);
    if (sourceWidth > 0)
      this.sprite("progress", progress.x, progress.y, (sourceWidth * progress.width) / 993, 4, [
        0,
        0,
        sourceWidth,
        4,
      ]);
    if (duet || panel !== "tv") {
      const seconds = Math.floor(Math.max(0, time));
      this.label(
        `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`,
        duet ? 910 : 235,
        duet ? 96 : 93,
        12,
        0xe8994f,
      );
      this.label(
        Chart.songCaption(artist, title),
        duet ? 787 : 155,
        duet ? 96 : 76,
        12,
        0xffffff,
        0.5,
      );
    }
    const partitioned = duet && !!score?.duetRoles;
    if (duet || panel !== "tv") this.sprite(duet ? "duetBoard" : "board", 0, 121, 1024, 132);
    this.sprite(duet ? "duetPositionMask" : "positionMask", 52, 119, 135, 85);
    this.sprite("positionLine", 187, duet ? 120 : 119, 5, 85);
    const top = 119,
      pitchTop = Math.fround(0.7798) * 576 - 323,
      pitchBottom = Math.fround(0.91167) * 576 - 323,
      pitchHeight = pitchBottom - pitchTop;
    const noteGap = Math.fround(0.0026041667) * 576,
      noteSpan = (pitchHeight - noteGap) / 2;
    const noteY = (p: number, row: number) =>
      partitioned
        ? pitchBottom -
          ((p - data.low) / (data.high - data.low)) * noteSpan +
          (row === 0 ? -(noteSpan + noteGap) : noteGap)
        : pitchBottom - ((p - data.low) / (data.high - data.low)) * pitchHeight;
    const rowY = (p: number, row: number) =>
      partitioned
        ? pitchBottom -
          (((p - data.low) / (data.high - data.low)) * pitchHeight) / 2 -
          (row === 0 ? pitchHeight / 2 : 0)
        : noteY(p, 0);
    const mesh = Chart.geometry(data, time, 1024),
      speed = Chart.scrollSpeed(data, 1024),
      pitchScale = partitioned ? 0.5 : 1;
    const pixelsPerUnit = (this.width / 1024) * (this.resolution ?? 1);
    const noteBottom = Math.max(204, noteY(data.low, 1) + (mesh.height * pitchScale) / 2);
    this.noteMask
      .clear()
      .rect(0, 119, 1024, noteBottom - 119)
      .fill(0xffffff);
    this.lyricMask.clear().rect(0, 204, 1024, 49).fill(0xffffff);
    this.chorusMask.clear().rect(0, 119, 1024, 85).fill(0xffffff);
    if (partitioned)
      for (const phrase of data.chorus) {
        const x = mesh.anchor + (phrase.start - time) * speed,
          end = mesh.anchor + (phrase.end - time) * speed;
        if (end <= 0 || x >= 1024) continue;
        const tile = 85,
          cap = Math.min(tile, (end - x) / 2);
        const piece = (key: TextureKey, at: number, width: number, sx = 0) => {
          const left = Math.round(at * pixelsPerUnit) / pixelsPerUnit;
          const right = Math.round((at + width) * pixelsPerUnit) / pixelsPerUnit;
          if (right > left)
            this.sprite(key, left, top, right - left, tile, [sx, 0, (87 * width) / tile, 87]).mask =
              this.chorusMask;
        };
        piece("chorusLeft", x, cap);
        for (
          let at = x + cap + Math.max(0, Math.floor(-(x + cap) / tile)) * tile;
          at < Math.min(end - cap, 1024);
          at += tile
        )
          piece("chorusMiddle", at, Math.min(tile, end - cap - at));
        piece("chorusRight", end - cap, cap, 87 * (1 - cap / tile));
      }
    for (const bar of mesh.rapBars)
      for (const row of partitioned
        ? bar.role === 3
          ? [0, 1]
          : bar.role === 2
            ? [1]
            : [0]
        : [0]) {
        const initial = partitioned ? (bar.role === 2 ? 6 : bar.role === 3 ? 7 : 5) : 5,
          color = state?.rapResults?.[bar.group] ?? (bar.x <= 187 ? 0 : initial),
          key = (
            [
              "rapWhite",
              "rapRed",
              "rapGreen",
              "rapBlue",
              "rapYellow",
              "rapBlue",
              "rapRed",
              "rapYellow",
            ] as const
          )[color];
        // 0x54E390 / 0x69F910: state 1 hides the bar, but not its sentence tail.
        if (color !== 1)
          this.sprite(
            key,
            bar.x,
            noteY(data.high, row),
            8 * pitchScale,
            partitioned ? noteSpan : pitchHeight,
          ).mask = this.noteMask;
        if (bar.tail)
          this.sprite(
            "sentenceTail",
            bar.tail.x - bar.tail.width / 2,
            partitioned ? top + row * 43.25 : top,
            bar.tail.width,
            partitioned ? 41.75 : 85,
          ).mask = this.noteMask;
      }
    // 0x6A0220: only an unjudged initial-color bar triggers on its first crossing frame.
    if (discontinuous) this.rapFlashAt = null;
    else if (
      mesh.rapBars.some(
        (bar) =>
          bar.x <= 187 && bar.x + dt * speed > 187 && state?.rapResults?.[bar.group] === undefined,
      )
    )
      this.rapFlashAt = time;
    // 0x69F1C0 / 0x69EEA0: shared 40 ms pulse, restarted by the latest trigger.
    const flashAge = this.rapFlashAt === null ? Infinity : time - this.rapFlashAt;
    if (!this.reducedMotion && flashAge < 0.04) {
      const alpha = 1 - Math.abs(flashAge - 0.02) / 0.02;
      this.sprite("rapFlashBack", 59, 117, 197, 88).alpha = 0.5 + alpha * 0.5;
      const glow = this.sprite("rapFlashGlow", 91, 118, 148, 88),
        line = this.sprite("rapFlashLine", 182, 121, 18, 83);
      glow.alpha = line.alpha = alpha;
      glow.blendMode = line.blendMode = "add";
    }
    for (const group of mesh.drawGroups)
      for (const row of partitioned
        ? group.role === 3
          ? [0, 1]
          : group.role === 2
            ? [1]
            : [0]
        : [0]) {
        const y = (p: number) => noteY(p, row),
          star = group.star;
        const glow = this.sprite(
          "star",
          star.x,
          y(star.pitch),
          87.5 * pitchScale,
          48.75 * pitchScale,
        );
        glow.anchor.set(0.5);
        const angle = this.reducedMotion ? 0 : time * 0.3;
        const cos = Math.cos(angle),
          sin = Math.sin(angle);
        // Canvas used translate * scale(1024,576) * rotate, not rotate * scale.
        glow.setFromMatrix(
          new Matrix(
            (cos * 87.5 * pitchScale) / glow.texture.width,
            (sin * (576 / 1024) * 87.5 * pitchScale) / glow.texture.width,
            (-sin * (1024 / 576) * 48.75 * pitchScale) / glow.texture.height,
            (cos * 48.75 * pitchScale) / glow.texture.height,
            star.x,
            y(star.pitch),
          ),
        );
        glow.alpha = this.reducedMotion ? 0.55 : this.pulse.alpha;
        glow.blendMode = "add";
        this.sprite(
          "headCore",
          star.x - 40 * pitchScale,
          y(star.pitch) - 22.5 * pitchScale,
          80 * pitchScale,
          45 * pitchScale,
        ).blendMode = "add";
        for (const segment of group.segments) {
          const dx = segment.endX - segment.x;
          if (dx === 0) continue;
          const key = partitioned
            ? group.role === 1
              ? "duetBlue"
              : group.role === 2
                ? "duetPink"
                : "duetYellow"
            : segment.part;
          const crop: Crop | null = partitioned
            ? [
                segment.part === "left" ? 0 : segment.part === "right" ? 24 : 8,
                0,
                segment.part === "middle" ? 16 : 8,
                8,
              ]
            : null;
          const h = mesh.height * pitchScale,
            w = Math.abs(dx) + (segment.part === "right" ? 0 : 0.5 / pixelsPerUnit);
          const sprite = this.sprite(key, 0, 0, w, h, crop),
            texture = sprite.texture;
          const shear = (y(segment.endPitch) - y(segment.pitch)) / Math.abs(dx);
          sprite.mask = this.noteMask;
          sprite.setFromMatrix(
            new Matrix(
              (Math.sign(dx) * w) / texture.width,
              (shear * w) / texture.width,
              0,
              h / texture.height,
              segment.x,
              y(segment.pitch) - h / 2,
            ),
          );
        }
        if (group.tail)
          this.sprite(
            "sentenceTail",
            group.tail.x - group.tail.width / 2,
            partitioned ? top + row * 43.25 : top,
            group.tail.width,
            partitioned ? 41.75 : 85,
          ).mask = this.noteMask;
      }
    const inputs = [
      { pitch: state?.pitch, target: state?.target, category: state?.category },
      { pitch: state?.duetPitch, target: 0, category: state?.duetGrade, scoring: !!state?.target },
    ];
    // 0x54D8D0 / 0x55A060: visibility follows recorded pitch, not Rap sentence boundaries.
    inputs.forEach((input, i) => {
      if (!input.pitch || (partitioned && i === 1 && role !== 3)) {
        this.poses[i] = null;
        return;
      }
      if (dt > 0 || discontinuous || !this.poses[i])
        this.poses[i] = Chart.cursorStep(
          this.poses[i],
          input,
          data.low,
          data.high,
          dt,
          discontinuous,
          (partitioned ? pitchHeight / 2 : pitchHeight) / 576,
        );
      const pose = this.poses[i]!,
        yy = rowY(data.low + pose.position * (data.high - data.low), i === 1 || role === 2 ? 1 : 0),
        scale = duet ? 0.7 : 1;
      const cursor = this.sprite("cursor", mesh.anchor - 5.12, yy, 51.2 * scale, 17.28 * scale);
      cursor.anchor.set(1, 0.5);
      const cos = Math.cos(-pose.angle),
        sin = Math.sin(-pose.angle);
      cursor.setFromMatrix(
        new Matrix(
          (cos * 51.2 * scale) / cursor.texture.width,
          (sin * (576 / 1024) * 51.2 * scale) / cursor.texture.width,
          (-sin * (1024 / 576) * 17.28 * scale) / cursor.texture.height,
          (cos * 17.28 * scale) / cursor.texture.height,
          mesh.anchor - 5.12,
          yy,
        ),
      );
      cursor.tint = { green: 0x00ff00, yellow: 0xffff00, red: 0xff0000, gray: 0x4d4d4d }[
        pose.color
      ];
    });
    for (const token of Chart.lyricLayout(
      data,
      time,
      1024,
      (text) => CanvasTextMetrics.measureText(text, this.lyricStyle).width,
    ))
      this.label(
        token.text,
        token.x,
        236,
        24,
        token.active ? 0x00ff00 : 0xffffff,
        0,
        "alphabetic",
      ).mask = this.lyricMask;
    const cue = panel === "tv" ? null : Chart.countdownAt(data.countdowns, time);
    if (cue) {
      const tint = duet && cue.role === 2 ? 0xff8080 : duet && cue.role === 3 ? 0xffffff : 0x9999ff;
      this.sprite("countdownMic", 3, 208, 31, 34).tint = tint;
      for (let i = 0; i < 4; i++) {
        const lit = cue.state > i + 1;
        this.sprite(lit ? "countdownLit" : "countdownDim", 33 + 26 * i, 213, 30, 30).tint = lit
          ? tint
          : 0xffffff;
      }
    }
    this.end();
  }
  glyph(key: GlyphKey, index: number): TextureKey {
    const name: TextureKey = `glyph:${key}:${index}`;
    if (!this.textures[name]) {
      const canvas = document.createElement("canvas");
      canvas.width = key === "completion" ? 21 : 14;
      canvas.height = key === "completion" ? 27 : 13;
      const context = canvas.getContext("2d")!;
      context.imageSmoothingEnabled = false;
      const image = this.textures[atlases[key][0]]!.source.resource as CanvasImageSource;
      if (key === "completion") context.drawImage(image, index * 19, 0, 19, 25, 1, 1, 19, 25);
      else
        for (let row = 0; row < 11; row++) {
          const left = countEdge(index, row),
            width = countEdge(index + 1, row) - left;
          context.drawImage(image, left, row, width, 1, left - index * 8 + 2, row + 1, width, 1);
        }
      // Isolated padded glyphs preserve Canvas filtering without bleeding adjacent atlas digits.
      const texture = new Texture({ source: new CanvasSource({ resource: canvas }) });
      this.textures[name] = texture;
      this.glyphs.push(texture);
    }
    return name;
  }
  number(
    value: string | number,
    key: keyof typeof atlases | FieldKey,
    x: number,
    y: number,
    align: "left" | "center" | "right" = "center",
  ) {
    const [file, cw, ch, count] =
        key in atlases ? atlases[key as keyof typeof atlases] : atlases.small,
      chars =
        typeof value === "number" && !Number.isInteger(value)
          ? String(Number(value.toPrecision(6)))
          : String(value);
    if (align === "center") {
      x -= (chars.length * cw) / 2;
      y -= ch / 2;
    } else if (align === "right") x -= chars.length * cw;
    for (const char of chars) {
      const index = /\d/.test(char)
        ? Number(char)
        : char === "." && count === 12
          ? 11
          : char === "-" && count === 12
            ? 10
            : -1;
      if (char === "%") this.sprite("complete_sign", x, y, 19, 25);
      else if (key === "groupCount" && index >= 0)
        this.sprite(this.glyph(key, index), x - 2, y - 1, 14, 13);
      else if (key === "completion" && index >= 0)
        this.sprite(this.glyph(key, index), x - 1, y - 1, 21, 27);
      else if (index >= 0) this.sprite(file, x, y, cw, ch, [index * cw, 0, cw, ch]);
      else this.label(char, x, y, ch, 0xffffff, 0, "top", "sans-serif");
      x += cw;
    }
  }
  settlement(replay: Replay, panel: "normal" | "tv" = "normal", selected = 0) {
    if (this.width <= 0 || this.height <= 0) return;
    const height = (this.height * 1024) / this.width;
    this.begin(height);
    const data = replay.metadata.settlement,
      duet = ["duet", "relay", "survival"].includes(data?.kind);
    const scale = 1024 / (duet ? 923 : panel === "tv" ? 1024 : 1001);
    this.scene.scale.set(scale);
    if (!data?.supported) this.label("合作结算布局尚未确认；原始结算块可导出。", 24, 40, 18);
    else if (duet) {
      const y = height / scale - 307;
      this.sprite("hezuojiesuan", 0, y, 923, 307);
      for (const [file, x, fy, w, h] of groupImages(data)) this.sprite(file, x, y + fy, w, h);
      for (const [value, key, x, fy, align] of duetNumbers(
        data.group!,
        data.kind === "survival" ? "survival" : data.kind === "relay",
      ))
        this.number(value, key, x, y + fy, align);
      data.group!.judgements.forEach((_, i) =>
        this.label(
          replay.metadata.names[i + 1] || `结算槽 ${i + 1}`,
          215,
          y + 137 + 30 * i,
          14,
          0x40ccff,
          0.5,
          "middle",
          "sans-serif",
          136,
        ),
      );
    } else if (panel === "tv") {
      this.sprite("tvBase", 0, height - 576, 1024, 576);
      this.sprite("tvOverlay", 0, height - 576, 1024, 576);
      const y = height - 135;
      this.sprite("jiesuantv", 312, y, 340, 124);
      const percent = tvPercent(
        replay.streams.find((s) => s.index === selected),
        SRP.scoreForStream(replay, selected),
      );
      this.number((percent ?? 0).toFixed(2), "tv", 393, y + 58, "left");
    } else {
      const players = data.players.slice(
          0,
          replay.metadata.names[2] || replay.streams.length > 1 ? 2 : 1,
        ),
        h = 188 * players.length,
        y = height / scale - h;
      this.sprite(players.length === 2 ? "pkmianban" : "jiesuanmianban", 0, y, 1001, h);
      for (const p of players) {
        this.label(
          replay.metadata.names[p.slot + 1] || `演唱者 ${p.slot + 1}`,
          53,
          y + p.slot * 188 + 10,
          16,
          0x00bbff,
          0,
          "top",
          "sans-serif",
        );
        const rank = rankImage(p);
        if (rank) this.sprite(rank, 571, y + p.slot * 188 + 111.5, 172, 97);
        for (const [key, , x, fy] of fields)
          this.number(
            p[key] ?? "—",
            key,
            x,
            y + p.slot * 188 + fy,
            key === "completion" ? "right" : "center",
          );
        if (p.completion !== null) this.number("%", "completion", 538, y + p.slot * 188 + 159);
      }
    }
    this.end();
  }
  destroy() {
    this.container.destroy({ children: true });
    for (const { pool } of this.crops.values()) for (const texture of pool) texture.destroy(false);
    for (const texture of this.glyphs) texture.destroy(true);
    this.glyphs = [];
    this.crops.clear();
  }
}
export { canvasHeightRatio };
