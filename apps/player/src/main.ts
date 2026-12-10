import "./style.css";
import { Application, Container, Graphics, Text } from "pixi.js";
import { createHud } from "@srp/hud";
import { preloadBgm } from "./bgm";
import { PlayerController } from "./controller";
import { loadUiAssets } from "./ui/assets";
import { BackgroundLayer } from "./ui/background-layer";
import { CONTROL_HEIGHT, CONTROL_WIDTH, ControlView } from "./ui/control-view";
import { CursorLayer } from "./ui/cursor-layer";
import { STAGE_TOTAL_HEIGHT, STAGE_WIDTH, StageView } from "./ui/stage-view";
import { UI_FONT } from "./ui/widgets";

const SHELL_W = CONTROL_WIDTH;
const SHELL_GAP = 4;
const SHELL_H = STAGE_TOTAL_HEIGHT + SHELL_GAP + CONTROL_HEIGHT;

interface BlockNotice {
  title: string;
  desc: string;
}

function detectUnsupportedEnv(): BlockNotice | null {
  const ua = navigator.userAgent || "";
  if (/MicroMessenger/i.test(ua)) {
    return {
      title: "请使用系统浏览器打开",
      desc: "检测到微信内置浏览器，请点击右上角「···」选择在系统浏览器中打开本页面。",
    };
  }
  const isMobileUa =
    /Android|iPhone|iPad|iPod|Mobile|Tablet|HarmonyOS|Windows Phone|BlackBerry|Opera Mini|IEMobile/i.test(
      ua,
    );
  const isIpadDesktopUa = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  const isTouchOnly =
    matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
  if (isMobileUa || isIpadDesktopUa || isTouchOnly) {
    return {
      title: "仅支持桌面端浏览器",
      desc: "本播放器仅面向桌面端屏幕与鼠标交互设计，请使用电脑浏览器访问。",
    };
  }
  return null;
}

function showBlockNotice(host: HTMLElement, notice: BlockNotice): void {
  const screen = document.createElement("div");
  screen.className = "boot-screen";
  const card = document.createElement("div");
  card.className = "boot-card";
  const title = document.createElement("h1");
  title.className = "boot-title";
  title.textContent = notice.title;
  const desc = document.createElement("p");
  desc.className = "boot-desc";
  desc.textContent = notice.desc;
  card.append(title, desc);
  screen.append(card);
  host.append(screen);
}

function createLoadingOverlay(host: HTMLElement) {
  const screen = document.createElement("div");
  screen.className = "boot-screen";
  const card = document.createElement("div");
  card.className = "boot-card";

  const title = document.createElement("h1");
  title.className = "boot-title";
  title.textContent = "巨星 SRP 录像播放器";

  const track = document.createElement("div");
  track.className = "boot-progress-track";
  const fill = document.createElement("div");
  fill.className = "boot-progress-fill";
  track.append(fill);

  const meta = document.createElement("div");
  meta.className = "boot-meta";
  const statusEl = document.createElement("span");
  statusEl.textContent = "正在初始化渲染引擎…";
  const pctEl = document.createElement("span");
  pctEl.textContent = "0%";
  meta.append(statusEl, pctEl);

  card.append(title, track, meta);
  screen.append(card);
  host.append(screen);

  return {
    setProgress(pct: number, status: string) {
      const clamped = Math.max(0, Math.min(100, Math.round(pct)));
      fill.style.width = `${clamped}%`;
      pctEl.textContent = `${clamped}%`;
      statusEl.textContent = status;
    },
    showError(message: string) {
      statusEl.textContent = "资源加载失败";
      const errEl = document.createElement("p");
      errEl.className = "boot-error";
      errEl.textContent = message;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "boot-retry";
      retry.textContent = "重新加载";
      retry.addEventListener("click", () => location.reload());
      card.append(errEl, retry);
    },
    dismiss() {
      screen.classList.add("fade-out");
      window.setTimeout(() => screen.remove(), 260);
    },
  };
}

async function boot(): Promise<void> {
  const host = document.getElementById("app");
  if (!host) throw new Error("#app not found");

  const blocked = detectUnsupportedEnv();
  if (blocked) {
    showBlockNotice(host, blocked);
    return;
  }

  const loader = createLoadingOverlay(host);

  try {
    const app = new Application();
    await app.init({
      resizeTo: window,
      backgroundColor: 0x000000,
      antialias: true,
      resolution: Math.min((window.devicePixelRatio || 1) * 1.5, 3),
      autoDensity: true,
    });
    host.appendChild(app.canvas);

    if (import.meta.env.DEV) {
      (globalThis as { __PIXI_APP__?: Application }).__PIXI_APP__ = app;
      void import("@pixi/devtools").then(({ initDevtools }) => initDevtools({ app }));
    }

    // Track UI sprites (50%), HUD textures (25%), and BGM audio (25%) in parallel
    let uiRatio = 0;
    let hudDone = false;
    let bgmDone = false;
    let uiLabel = "正在加载界面与背景资源…";

    const updateLoader = () => {
      const pct = uiRatio * 50 + (hudDone ? 25 : 0) + (bgmDone ? 25 : 0);
      const label =
        uiRatio < 1
          ? uiLabel
          : !hudDone
            ? "正在加载演唱 HUD 资源…"
            : !bgmDone
              ? "正在预加载大厅 BGM…"
              : "正在进入播放器…";
      loader.setProgress(pct, label);
    };

    const [assets, hud] = await Promise.all([
      loadUiAssets((done, total) => {
        uiRatio = total > 0 ? done / total : 1;
        uiLabel = `正在加载界面与背景资源 (${done}/${total})`;
        updateLoader();
      }),
      createHud().then((h) => {
        hudDone = true;
        updateLoader();
        return h;
      }),
      preloadBgm().then(() => {
        bgmDone = true;
        updateLoader();
      }),
    ]);

    const ctrl = new PlayerController();

    // Hidden file input for native file dialog
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".srp";
    fileInput.style.display = "none";
    document.body.appendChild(fileInput);

    const openFile = () => {
      fileInput.value = "";
      fileInput.click();
    };
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (file) void ctrl.loadFile(file);
    });

    // 1. Authentic SuperStar 2.0 FiveStarBackground (b/c/d/a.png + snow.png) over pure black
    const bgLayer = new BackgroundLayer(
      assets.bgA,
      assets.bgB,
      assets.bgC,
      assets.bgD,
      assets.bgSnow,
    );
    bgLayer.label = "BackgroundLayer";
    const reducedMotionMedia = matchMedia("(prefers-reduced-motion: reduce)");
    bgLayer.setReducedMotion(reducedMotionMedia.matches);
    reducedMotionMedia.addEventListener("change", () =>
      bgLayer.setReducedMotion(reducedMotionMedia.matches),
    );
    app.stage.addChild(bgLayer);

    // 2. Centered player shell (844px stage on top + 972x233 control panel below)
    const uiRoot = new Container();
    uiRoot.label = "PlayerShell";
    const stageView = new StageView(ctrl, assets, hud, openFile);
    stageView.label = "StageView";
    stageView.position.set(Math.round((SHELL_W - STAGE_WIDTH) / 2), 0);
    const controlView = new ControlView(ctrl, assets);
    controlView.label = "ControlView";
    controlView.position.set(0, STAGE_TOTAL_HEIGHT + SHELL_GAP);
    uiRoot.addChild(stageView, controlView);
    app.stage.addChild(uiRoot);

    // 3. Drag-and-drop overlay
    const dropOverlay = new Container();
    dropOverlay.visible = false;
    const dropBg = new Graphics();
    const dropText = new Text({
      text: "释放 .srp 录像文件以加载",
      style: { fontFamily: UI_FONT, fontSize: 18, fontWeight: "700", fill: 0xe6f5ff },
    });
    dropText.anchor.set(0.5);
    dropOverlay.addChild(dropBg, dropText);
    app.stage.addChild(dropOverlay);

    // 4. Topmost native WebGL cursor + additive sparkle trail
    const cursorLayer = new CursorLayer(assets.cursorArrows, assets.cursorTail);
    cursorLayer.label = "CursorLayer";
    app.stage.addChild(cursorLayer);

    const layout = () => {
      const w = app.screen.width;
      const h = app.screen.height;

      bgLayer.resize(w, h);

      // Scale the centered player shell up or down to fill the viewport cleanly with margin
      const padX = 32;
      const padY = 24;
      const scale = Math.min((w - padX) / SHELL_W, (h - padY) / SHELL_H);
      uiRoot.scale.set(scale);
      uiRoot.position.set(
        Math.round((w - SHELL_W * scale) / 2),
        Math.round((h - SHELL_H * scale) / 2),
      );
      stageView.setHudResolution(app.renderer.resolution * scale);

      dropBg
        .clear()
        .rect(0, 0, w, h)
        .fill({ color: 0x050d1e, alpha: 0.78 })
        .roundRect(Math.round(w / 2 - 200), Math.round(h / 2 - 44), 400, 88, 12)
        .fill({ color: 0x0b1f40, alpha: 0.92 })
        .stroke({ color: 0x7fd4ff, width: 2 });
      dropText.position.set(w / 2, h / 2);
    };

    layout();
    app.renderer.on("resize", layout);

    // Sync views whenever controller state changes
    const unsub = ctrl.subscribe(() => {
      stageView.syncState();
      controlView.syncState();
    });

    // Main 60fps ticker: drives playback, background, HUD, and additive cursor trail
    app.ticker.add((ticker) => {
      ctrl.tick();
      bgLayer.update(ticker.deltaMS);
      stageView.updatePlayback();
      controlView.updatePlayback();
      cursorLayer.update(ticker.deltaMS);
    });

    // Drag & drop
    let dragDepth = 0;
    const onDragEnter = (e: DragEvent) => {
      e.preventDefault();
      dragDepth++;
      dropOverlay.visible = true;
    };
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropOverlay.visible = false;
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragDepth = 0;
      dropOverlay.visible = false;
      const file = e.dataTransfer?.files?.[0];
      if (file) void ctrl.loadFile(file);
    };

    // Keyboard shortcuts
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === "Space") {
        e.preventDefault();
        void ctrl.togglePlay();
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        void ctrl.fastForward(-5);
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        void ctrl.fastForward(5);
      }
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("keydown", onKeyDown);

    window.addEventListener("beforeunload", () => {
      unsub();
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("keydown", onKeyDown);
      cursorLayer.dispose();
      ctrl.dispose();
      app.destroy(true, { children: true });
    });

    loader.setProgress(100, "准备就绪");
    loader.dismiss();
  } catch (e) {
    loader.showError(e instanceof Error ? e.message : String(e));
  }
}

void boot();
