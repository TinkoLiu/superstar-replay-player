import { Container, Graphics, Rectangle, Sprite, Text, Texture, type FederatedPointerEvent } from "pixi.js";
import type { SpriteFrames4 } from "./assets";

export const UI_FONT = '"Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif';
export const MONO_FONT = 'Consolas, "SFMono-Regular", monospace';

export class SpriteButton extends Container {
  private readonly sprite: Sprite;
  private frames: SpriteFrames4;
  private disabled = false;
  private hovered = false;
  private pressed = false;
  private normalFrameIndex = 0;

  constructor(frames: SpriteFrames4, onClick: () => void) {
    super();
    this.frames = frames;
    this.sprite = new Sprite(frames[0]);
    this.addChild(this.sprite);
    this.eventMode = "static";
    this.cursor = "pointer";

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
  }

  setFrames(frames: SpriteFrames4): void {
    if (this.frames !== frames) {
      this.frames = frames;
      this.sync();
    }
  }

  setNormalFrame(index: 0 | 3): void {
    if (this.normalFrameIndex !== index) {
      this.normalFrameIndex = index;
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
    if (this.disabled) this.sprite.texture = this.frames[3];
    else if (this.pressed) this.sprite.texture = this.frames[2];
    else if (this.hovered) this.sprite.texture = this.frames[1];
    else this.sprite.texture = this.frames[this.normalFrameIndex];
  }
}

export interface TextButtonOptions {
  width: number;
  height: number;
  label: string;
  fontSize?: number;
  radius?: number;
  fill?: number;
  hoverFill?: number;
  activeFill?: number;
  border?: number;
  textColor?: number;
  transparent?: boolean;
  align?: "center" | "left";
}

export class TextButton extends Container {
  private readonly bg = new Graphics();
  private readonly text: Text;
  private readonly opts: Required<TextButtonOptions>;
  private disabled = false;
  private active = false;
  private hovered = false;
  private pressed = false;

  constructor(options: TextButtonOptions, onClick: () => void) {
    super();
    this.opts = {
      fontSize: 11,
      radius: 4,
      fill: 0x22467a,
      hoverFill: 0x3162a8,
      activeFill: 0x1e6b8f,
      border: 0x5280bd,
      textColor: 0xeaf4ff,
      transparent: false,
      align: "center",
      ...options,
    };
    this.addChild(this.bg);
    this.text = new Text({
      text: this.opts.label,
      style: {
        fontFamily: UI_FONT,
        fontSize: this.opts.fontSize,
        fontWeight: "600",
        fill: this.opts.textColor,
      },
    });
    this.addChild(this.text);
    this.hitArea = new Rectangle(0, 0, this.opts.width, this.opts.height);
    this.eventMode = "static";
    this.cursor = "pointer";

    this.on("pointerover", () => {
      this.hovered = true;
      this.redraw();
    });
    this.on("pointerout", () => {
      this.hovered = false;
      this.pressed = false;
      this.redraw();
    });
    this.on("pointerdown", () => {
      if (this.disabled) return;
      this.pressed = true;
      this.redraw();
    });
    this.on("pointerup", () => {
      if (this.disabled) return;
      const fire = this.pressed;
      this.pressed = false;
      this.redraw();
      if (fire) onClick();
    });
    this.on("pointerupoutside", () => {
      this.pressed = false;
      this.redraw();
    });
    this.redraw();
  }

  setLabel(label: string): void {
    if (this.text.text !== label) {
      this.text.text = label;
      this.positionText();
    }
  }

  setActive(active: boolean): void {
    if (this.active !== active) {
      this.active = active;
      this.redraw();
    }
  }

  setDisabled(disabled: boolean): void {
    if (this.disabled !== disabled) {
      this.disabled = disabled;
      this.cursor = disabled ? "default" : "pointer";
      if (disabled) this.pressed = false;
      this.redraw();
    }
  }

  private positionText(): void {
    const pad = 6;
    const maxW = this.opts.width - pad * 2;
    this.text.scale.set(1);
    if (this.text.width > maxW && this.text.width > 0) {
      // Truncate with ellipsis cleanly instead of squishing characters
      const raw = this.text.text;
      let lo = 1;
      let hi = raw.length;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        this.text.text = `${raw.slice(0, mid)}…`;
        if (this.text.width <= maxW) lo = mid;
        else hi = mid - 1;
      }
      this.text.text = `${raw.slice(0, lo)}…`;
    }
    this.text.x =
      this.opts.align === "left" ? pad : Math.round((this.opts.width - this.text.width) / 2);
    this.text.y = Math.round((this.opts.height - this.text.height) / 2);
  }

  private redraw(): void {
    const { width, height, radius, fill, hoverFill, activeFill, border, transparent } = this.opts;
    this.bg.clear();
    if (transparent) {
      if (this.hovered && !this.disabled) {
        this.bg.roundRect(0, 0, width, height, radius).fill({ color: 0xffffff, alpha: 0.22 });
      }
    } else {
      const bgCol = this.disabled
        ? 0x1b2b42
        : this.pressed
          ? activeFill
          : this.active
            ? activeFill
            : this.hovered
              ? hoverFill
              : fill;
      const borderCol = this.disabled ? 0x3b4d66 : this.active || this.hovered ? 0x7fd0ff : border;
      this.bg
        .roundRect(0, 0, width, height, radius)
        .fill({ color: bgCol, alpha: this.disabled ? 0.55 : 0.94 })
        .stroke({ color: borderCol, width: 1, alpha: this.disabled ? 0.5 : 0.9 });
    }
    this.text.alpha = this.disabled ? 0.48 : 1;
    this.positionText();
  }
}

export interface BarSliderOptions {
  width: number;
  height: number;
  fillTexture: Texture;
  drawTrack?: boolean;
  showThumb?: boolean;
  onChange: (ratio: number) => void;
}

export class BarSlider extends Container {
  private readonly fillMask = new Graphics();
  private readonly thumb?: Graphics;
  private readonly widthPx: number;
  private readonly heightPx: number;
  private readonly onChange: (ratio: number) => void;
  private disabled = false;
  private dragging = false;
  private value = 0;

  constructor(opts: BarSliderOptions) {
    super();
    this.widthPx = opts.width;
    this.heightPx = opts.height;
    this.onChange = opts.onChange;

    if (opts.drawTrack) {
      const track = new Graphics();
      track
        .roundRect(0, 0, opts.width, opts.height, opts.height / 2)
        .fill({ color: 0x060d1c, alpha: 0.85 })
        .stroke({ color: 0x5c8dc4, width: 1, alpha: 0.55 });
      this.addChild(track);
    }

    const fill = new Sprite(opts.fillTexture);
    fill.width = opts.width;
    fill.height = opts.height;
    fill.mask = this.fillMask;
    this.addChild(fill, this.fillMask);

    if (opts.showThumb) {
      const thumb = new Graphics();
      thumb
        .roundRect(-9, -3, 18, opts.height + 6, 6)
        .fill(0xd6ebfc)
        .stroke({ color: 0x5178a3, width: 1 });
      for (const ox of [-3, 0, 3]) {
        thumb.rect(ox - 0.5, 1, 1.5, opts.height - 2).fill(0x6c90b8);
      }
      this.thumb = thumb;
      this.addChild(thumb);
    }

    this.hitArea = new Rectangle(-4, -6, opts.width + 8, opts.height + 12);
    this.eventMode = "static";
    this.cursor = "pointer";

    const thumbHalf = opts.showThumb ? 9 : 0;
    const travel = Math.max(1, this.widthPx - thumbHalf * 2);

    const updateFromEvent = (e: FederatedPointerEvent) => {
      if (this.disabled) return;
      const local = this.toLocal(e.global);
      const r = Math.max(0, Math.min(1, (local.x - thumbHalf) / travel));
      this.setValue(r);
      this.onChange(r);
    };

    this.on("pointerdown", (e: FederatedPointerEvent) => {
      if (this.disabled) return;
      this.dragging = true;
      updateFromEvent(e);
    });
    this.on("globalpointermove", (e: FederatedPointerEvent) => {
      if (this.dragging) updateFromEvent(e);
    });
    const endDrag = () => {
      this.dragging = false;
    };
    this.on("pointerup", endDrag);
    this.on("pointerupoutside", endDrag);

    this.setValue(0);
  }

  setDisabled(disabled: boolean): void {
    this.disabled = disabled;
    this.cursor = disabled ? "default" : "pointer";
    if (this.thumb) this.thumb.alpha = disabled ? 0.6 : 1;
    if (disabled) this.dragging = false;
  }

  setValue(ratio: number): void {
    const r = Math.max(0, Math.min(1, ratio));
    this.value = r;
    const thumbHalf = this.thumb ? 9 : 0;
    const travel = Math.max(1, this.widthPx - thumbHalf * 2);
    const thumbX = thumbHalf + r * travel;
    const w = r <= 0 ? 0 : r >= 1 ? this.widthPx : Math.round(thumbX);
    this.fillMask.clear();
    if (w > 0) {
      this.fillMask.roundRect(0, 0, w, this.heightPx, this.heightPx / 2).fill(0xffffff);
    }
    if (this.thumb) {
      this.thumb.x = Math.round(thumbX);
    }
  }

  getValue(): number {
    return this.value;
  }
}

export class Tooltip extends Container {
  private readonly bg = new Graphics();
  private readonly textObj: Text;

  constructor() {
    super();
    this.textObj = new Text({
      text: "",
      style: { fontFamily: UI_FONT, fontSize: 11, fill: 0xeaf4ff },
    });
    this.addChild(this.bg, this.textObj);
    this.eventMode = "none";
    this.visible = false;
  }

  show(text: string, centerX: number, topY: number, maxWidth: number): void {
    this.textObj.text = text;
    const w = Math.ceil(this.textObj.width) + 16;
    const h = 22;
    this.bg
      .clear()
      .roundRect(0, 0, w, h, 4)
      .fill({ color: 0x09162b, alpha: 0.94 })
      .stroke({ color: 0x6ca8e8, width: 1, alpha: 0.85 });
    this.textObj.position.set(8, Math.round((h - this.textObj.height) / 2));
    const x = Math.max(4, Math.min(maxWidth - w - 4, Math.round(centerX - w / 2)));
    this.position.set(x, Math.round(topY - h - 6));
    this.visible = true;
  }

  hide(): void {
    this.visible = false;
  }
}
