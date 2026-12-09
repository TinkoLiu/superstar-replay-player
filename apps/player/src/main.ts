import "./style.css";
import { Application, Container, Graphics, Text } from "pixi.js";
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

async function boot(): Promise<void> {
  const host = document.getElementById("app");
  if (!host) throw new Error("#app not found");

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

  const [assets] = await Promise.all([loadUiAssets()]);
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
  const bgLayer = new BackgroundLayer(assets.bgA, assets.bgB, assets.bgC, assets.bgD, assets.bgSnow);
  bgLayer.label = "BackgroundLayer";
  const reducedMotionMedia = matchMedia("(prefers-reduced-motion: reduce)");
  bgLayer.setReducedMotion(reducedMotionMedia.matches);
  reducedMotionMedia.addEventListener("change", () => bgLayer.setReducedMotion(reducedMotionMedia.matches));
  app.stage.addChild(bgLayer);

  // 2. Centered player shell (844px stage on top + 972x233 control panel below)
  const uiRoot = new Container();
  uiRoot.label = "PlayerShell";
  const stageView = new StageView(ctrl, assets, openFile);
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
    uiRoot.position.set(Math.round((w - SHELL_W * scale) / 2), Math.round((h - SHELL_H * scale) / 2));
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
}

void boot();
