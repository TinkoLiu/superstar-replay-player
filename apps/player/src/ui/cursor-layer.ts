import { Container, Sprite, type Texture } from "pixi.js";

interface Particle {
  sprite: Sprite;
  born: number;
  active: boolean;
}

const MAX_PARTICLES = 15;
const PARTICLE_LIFE_MS = 800;

/**
 * Faithful PixiJS WebGL port of SuperStar.exe CursorAnim (0x628AA0/0x628E00)
 * and CursorTail (0x6284B0/0x6286E0/0x628960/0x6288C0).
 * See srp-player/assets/mouse/animation-notes.md.
 */
export class CursorLayer extends Container {
  private readonly arrows: Texture[];
  private readonly arrowA: Sprite;
  private readonly arrowB: Sprite;
  private readonly particles: Particle[] = [];

  private readonly mediaReduced = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly fine = matchMedia("(any-pointer: fine)");

  private index = 0;
  private alphaA = 1;
  private alphaB = 0;
  private pos: { x: number; y: number } | null = null;
  private previous: { x: number; y: number } | null = null;
  private lastSpawn = -Infinity;

  private readonly onMove: (e: PointerEvent) => void;
  private readonly onOut: (e: PointerEvent) => void;
  private readonly onHide: () => void;

  constructor(arrows: Texture[], tailTexture: Texture) {
    super();
    this.arrows = arrows;
    this.eventMode = "none";
    this.interactiveChildren = false;
    this.visible = false;

    // 0x461AE0 draws CursorTail first (underneath), with additive blend and top-left anchor (flags=3)
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const sprite = new Sprite(tailTexture);
      sprite.blendMode = "add";
      sprite.anchor.set(0, 0);
      sprite.visible = false;
      this.addChild(sprite);
      this.particles.push({ sprite, born: 0, active: false });
    }

    // 0x628E00 draws current arrow then next arrow with normal alpha blend
    this.arrowA = new Sprite(arrows[0]);
    this.arrowA.width = 32;
    this.arrowA.height = 32;
    this.arrowB = new Sprite(arrows[1]);
    this.arrowB.width = 32;
    this.arrowB.height = 32;
    this.arrowB.alpha = 0;
    this.addChild(this.arrowA, this.arrowB);

    this.onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || !this.fine.matches) {
        this.hide();
        return;
      }
      this.pos = { x: e.clientX - 4, y: e.clientY - 4 };
      this.visible = true;
      document.documentElement.classList.add("custom-mouse");
    };
    this.onOut = (e: PointerEvent) => {
      if (!e.relatedTarget) this.hide();
    };
    this.onHide = () => this.hide();

    document.addEventListener("pointermove", this.onMove);
    document.addEventListener("pointerout", this.onOut);
    window.addEventListener("blur", this.onHide);
    document.addEventListener("visibilitychange", this.onHide);
    this.mediaReduced.addEventListener("change", this.onHide);
    this.fine.addEventListener("change", this.onHide);
  }

  hide(): void {
    this.pos = null;
    this.previous = null;
    this.index = 0;
    this.alphaA = 1;
    this.alphaB = 0;
    this.lastSpawn = -Infinity;
    this.visible = false;
    for (const p of this.particles) {
      p.active = false;
      p.sprite.visible = false;
    }
    document.documentElement.classList.remove("custom-mouse");
  }

  update(deltaMS: number): void {
    if (!this.visible || !this.pos) return;
    const now = performance.now();
    const reduced = this.mediaReduced.matches;
    const frames60 = deltaMS / 16.6667;

    if (reduced) {
      this.arrowA.texture = this.arrows[0];
      this.arrowA.alpha = 1;
      this.arrowB.alpha = 0;
    } else {
      // 0x628AA0: asymmetric crossfade (-0.009 / +0.010 per 60Hz tick)
      this.alphaA = Math.max(0, this.alphaA - 0.009 * frames60);
      this.alphaB = Math.min(1, this.alphaB + 0.01 * frames60);
      if (this.alphaA === 0 && this.alphaB === 1) {
        this.index = (this.index + 1) % this.arrows.length;
        this.alphaA = 1;
        this.alphaB = 0;
      }
      this.arrowA.texture = this.arrows[this.index];
      this.arrowB.texture = this.arrows[(this.index + 1) % this.arrows.length];
      this.arrowA.alpha = this.alphaA;
      this.arrowB.alpha = this.alphaB;

      // 0x628850: stationary fade-out over 800ms (0.00125/ms)
      let activeCount = 0;
      for (const p of this.particles) {
        if (!p.active) continue;
        const age = now - p.born;
        if (age >= PARTICLE_LIFE_MS) {
          p.active = false;
          p.sprite.visible = false;
        } else {
          p.sprite.alpha = Math.max(0, 1 - age * 0.00125);
          activeCount++;
        }
      }

      // 0x6286E0 / 0x628960: spawn at pos + (24, 25) along reverse motion ±60°, r=1..30, >64ms throttle
      const { x, y } = this.pos;
      if (x >= 0 && y >= 0) {
        const old = this.previous;
        this.previous = { x, y };
        if (old) {
          const moved = x !== old.x || y !== old.y;
          if ((moved || activeCount > 0) && now - this.lastSpawn > 64 && activeCount < MAX_PARTICLES) {
            const slot = this.particles.find((p) => !p.active);
            if (slot) {
              const dx = moved ? old.x - x : 24;
              const dy = moved ? old.y - y : 25;
              const spread = ((Math.floor(Math.random() * 60) + 1) * Math.PI) / 180;
              const angle = Math.atan2(dy, dx) + spread * (Math.random() < 0.5 ? -1 : 1);
              const radius = Math.floor(Math.random() * 30) + 1;
              const scale = 0.5 + Math.floor(Math.random() * 501) / 1000;
              slot.active = true;
              slot.born = now;
              slot.sprite.position.set(
                x + 24 + radius * Math.cos(angle),
                y + 25 + radius * Math.sin(angle),
              );
              slot.sprite.width = 17 * scale;
              slot.sprite.height = 17 * scale;
              slot.sprite.alpha = 1;
              slot.sprite.visible = true;
              this.lastSpawn = now;
            }
          }
        }
      }
    }

    this.arrowA.position.set(this.pos.x, this.pos.y);
    this.arrowB.position.set(this.pos.x, this.pos.y);
  }

  dispose(): void {
    this.hide();
    document.removeEventListener("pointermove", this.onMove);
    document.removeEventListener("pointerout", this.onOut);
    window.removeEventListener("blur", this.onHide);
    document.removeEventListener("visibilitychange", this.onHide);
    this.mediaReduced.removeEventListener("change", this.onHide);
    this.fine.removeEventListener("change", this.onHide);
  }
}
