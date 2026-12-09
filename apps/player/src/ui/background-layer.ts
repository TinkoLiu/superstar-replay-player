import { Container, Sprite, type Texture } from "pixi.js";

interface SnowFlake {
  sprite: Sprite;
  phase: number;
  vy: number;
  swayAmp: number;
  vr: number;
}

const CYCLE_SECONDS = 4.2;
const SNOW_COUNT = 26;

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Reproduces `FiveStarBackground` (`Data/SceneSound/{b,c,d,a}.png`) + `Data/Effect/BGND/snow.png`
 * over pure black, keeping 1024x768 proportions intact on widescreen desktop viewports.
 */
export class BackgroundLayer extends Container {
  private readonly layerB: Sprite;
  private readonly layerC: Sprite;
  private readonly layerD: Sprite;
  private readonly layerA: Sprite;
  private readonly snowContainer = new Container();
  private readonly flakes: SnowFlake[] = [];
  private elapsed = 0;
  private widthPx = 1024;
  private heightPx = 768;
  private reducedMotion = false;

  constructor(a: Texture, b: Texture, c: Texture, d: Texture, snow: Texture) {
    super();
    this.eventMode = "none";
    this.interactiveChildren = false;

    // Exact draw order from FiveStarBackground::LoadTextures (0x730d90): b -> c -> d -> a
    this.layerB = new Sprite(b);
    this.layerC = new Sprite(c);
    this.layerD = new Sprite(d);
    this.layerA = new Sprite(a);

    for (const s of [this.layerB, this.layerC, this.layerD]) {
      s.anchor.set(0.5);
      this.addChild(s);
    }

    // Bottom-right anchor keeps the golden 5-pointed star "2" + reflection uncropped at any aspect ratio
    this.layerA.anchor.set(1, 1);
    this.layerA.alpha = 0.88;
    this.addChild(this.layerA);

    this.addChild(this.snowContainer);
    for (let i = 0; i < SNOW_COUNT; i++) {
      const sprite = new Sprite(snow);
      sprite.anchor.set(0.5);
      sprite.blendMode = "add";
      const ratio = Math.random();
      const size = 6 + ratio * 12;
      sprite.width = size;
      sprite.height = size;
      sprite.alpha = 0.16 + ratio * 0.36;
      this.snowContainer.addChild(sprite);
      this.flakes.push({
        sprite,
        phase: Math.random() * Math.PI * 2,
        vy: 14 + ratio * 16,
        swayAmp: 8 + Math.random() * 12,
        vr: -0.45 + Math.random() * 0.9,
      });
    }

    this.layerB.alpha = 0.9;
    this.layerC.alpha = 0.2;
    this.layerD.alpha = 0.42;
    this.scatterSnow();
  }

  private scatterSnow(): void {
    for (const f of this.flakes) {
      f.sprite.position.set(Math.random() * this.widthPx, Math.random() * this.heightPx);
      f.sprite.rotation = Math.random() * Math.PI * 2;
    }
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    this.snowContainer.visible = !reduced;
    if (reduced) {
      this.layerB.alpha = 0.9;
      this.layerC.alpha = 0.32;
      this.layerD.alpha = 0.44;
    }
  }

  resize(width: number, height: number): void {
    this.widthPx = width;
    this.heightPx = height;

    // Cover-fit b/c/d across the full viewport so widescreen screens have no black side margins
    const bgScale = Math.max(width / 1024, height / 768);
    for (const s of [this.layerB, this.layerC, this.layerD]) {
      s.scale.set(bgScale);
      s.position.set(width / 2, height / 2);
    }

    // Keep the bottom-right 5-pointed star "2" slightly smaller & uncropped
    const starScale = Math.min(width / 1024, height / 768) * 0.72;
    this.layerA.scale.set(starScale);
    this.layerA.position.set(width, height);

    this.scatterSnow();
  }

  private pulse(fadeIn: number, fadeOut: number, holdOff: number): number {
    const period = fadeIn + fadeOut + holdOff;
    const phase = this.elapsed % period;
    if (phase < fadeIn) return smoothstep(phase / fadeIn);
    if (phase < fadeIn + fadeOut) return smoothstep(1 - (phase - fadeIn) / fadeOut);
    return 0;
  }

  update(deltaMS: number): void {
    if (this.reducedMotion) return;
    const dt = Math.min(0.1, deltaMS / 1000);
    this.elapsed += dt;

    // Fade ratios from FiveStarBackground::LoadTextures (0x730d90), softened in intensity
    this.layerB.alpha = 0.9;
    this.layerC.alpha = 0.14 + 0.62 * this.pulse(CYCLE_SECONDS * 0.2, CYCLE_SECONDS * 0.2, CYCLE_SECONDS * 0.6);
    this.layerD.alpha = 0.2 + 0.42 * this.pulse(CYCLE_SECONDS * 0.5, CYCLE_SECONDS * 0.5, 0);

    for (const f of this.flakes) {
      f.sprite.x += Math.sin(this.elapsed * 2.2 + f.phase) * f.swayAmp * dt;
      f.sprite.y += f.vy * dt;
      f.sprite.rotation += f.vr * dt;
      if (f.sprite.y > this.heightPx + 20) {
        f.sprite.y = -20;
        f.sprite.x = Math.random() * this.widthPx;
      } else if (f.sprite.x < -20) {
        f.sprite.x = this.widthPx + 20;
      } else if (f.sprite.x > this.widthPx + 20) {
        f.sprite.x = -20;
      }
    }
  }
}
