# @srp/player（纯 PixiJS 游戏风格 SRP 录像播放器）

面向桌面浏览器的巨星 SRP 录像播放器，参考原版游戏录像回放界面的“上舞台框 + 下控制窗”布局，采用客户端提取的原版贴图、4 态精灵按钮与动态五角星背景，基于 **纯 PixiJS v8** + `@srp/core` + `@srp/hud` 在单个 WebGL 画布中完成渲染。

## 特性概览

- **纯 PixiJS v8 单画布渲染**：全窗口自适应高 DPI 画布，居中按视口等比缩放 `844px` 舞台框与 `972×233` 控制窗；`STAGE_SCREEN_HEIGHT`（当前 `360`）可单点调节。
- **动态原版背景**：复刻客户端 `FiveStarBackground`（`bg-b / bg-c / bg-d / bg-a` 四层脉冲渐变 + 飘落金色雪花 `snow.png`）。
- **原生 WebGL 鼠标与拖尾**：8 帧渐变指针 + `cursortail.png`（`blendMode = "add"`），在舞台最顶层渲染。
- **上半区（舞台与播放条）**：
  - 承载 `@srp/hud` 演唱 HUD（原唱 `--` 曲名、音高线、歌词）与各模式结算画面。
  - 底栏 `stage-bezel.png` 槽位：进度条、回到开头、中央打开录像（`.srp`）、播放/暂停、大厅 BGM、全部静音、关闭当前录像、项目主页（GitHub），均带悬浮提示。
- **下半区（控制区）**：
  - `2 : 4 : 4` 三栏平铺：**曲目列表**（最多 2 张多行卡片）、**音量控制**（各音轨滑条/静音 + `默认均衡` / `纯人声` / `纯伴奏` 预设）、**录像信息与导出**（模式、版本、时长、大小、演唱 + `导出混音` / `导出纯人声` / `导出视频` 占位）。
  - 底部三枚原版药丸槽位：实时播放时钟、文件名、录制人与模式 / 编码进度、可按压翻转的「查看结算画面 / 返回演唱画面」按钮。
- **大厅 BGM**：44.1 kHz 精确循环、`0.3s` 淡入淡出；录像播放时自动淡出，暂停/播完/关闭后延迟 `0.8s` 自动恢复（不跨页持久化）。
- **离线 MP3 导出**：基于 `wasm-media-encoders`（单线程 WASM LAME，明文 HTTP 可用），在独立 Web Worker 中异步编码 192 kbps MP3 并上报实时百分比进度，不阻塞主线程渲染。

## 目录结构

```text
apps/player/
├── index.html
├── vite.config.ts
└── src/
    ├── main.ts                  # 全窗口 PixiJS Application、拖放与快捷键
    ├── style.css                # 全屏画布与自定义鼠标隐藏样式
    ├── controller.ts            # 播放状态、音量预设、BGM 联动与 MP3 导出调度
    ├── bgm.ts                   # 大厅 BGM（BGMusic.ogg）44.1 kHz 循环与 0.3s 淡入淡出
    ├── audio-export.ts          # Web Audio 解码/混音 + Worker 调度
    ├── mp3-worker.ts            # Web Worker 异步 WASM MP3 编码与进度上报
    ├── ui/
    │   ├── assets.ts            # 贴图预加载与独立离屏 canvas 4 态帧切分
    │   ├── background-layer.ts  # FiveStarBackground 动态背景与雪花粒子
    │   ├── widgets.ts           # SpriteButton / TextButton / BarSlider / Tooltip
    │   ├── stage-view.ts        # 上半区 844px 舞台框、@srp/hud 挂载与底栏播放条
    │   ├── control-view.ts      # 下半区 972×233 三栏控制窗与底部状态药丸
    │   └── cursor-layer.ts      # 顶层 Pixi 鼠标与 WebGL add 混合拖尾
    └── assets/
        ├── bg/                  # bg-a..d.png、snow.png
        ├── audio/BGMusic.ogg
        ├── mouse/               # cursor-0..7.png、cursortail.png
        └── ui/                  # 客户端提取的舞台框、控制窗、按钮与滑条贴图
```

## 运行与验证

在 `srp-next/public` 目录执行：

```sh
pnpm dev        # 启动 player 开发服务
pnpm typecheck  # TypeScript 类型检查
pnpm build      # 生产构建（输出到 apps/player/dist）
pnpm test       # 共享包 Vitest 回归测试
```
