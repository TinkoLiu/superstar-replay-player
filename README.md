# SRP Player

巨星 SRP 录像播放器项目，使用 pnpm workspace 管理应用与共享包。

## 项目结构

- [`apps/player`](apps/player/README.md)：游戏风格桌面端播放器，纯 PixiJS v8 + TypeScript + 客户端原版 UI 贴图，已接入 `@srp/core` 与 `@srp/hud`。
- [`packages/core`](packages/core/README.md)：录像解析、谱面计算、音频播放与 WAV 导出，不依赖 Vue 或 Pixi。
- [`packages/hud`](packages/hud/README.md)：基于 Pixi 的演唱 HUD 与结算渲染。
- `tests`：共享包的合成数据回归测试。

## 开发

在本目录执行：

```sh
pnpm install
pnpm dev
```

其他常用命令：

```sh
pnpm build         # 构建 player
pnpm typecheck     # 类型检查
pnpm test          # Vitest 回归测试
pnpm lint          # Oxlint 检查共享包与测试
pnpm format       # Oxfmt 格式化
```

应用负责界面、场景和更新循环，core 提供播放时间与录像状态，HUD 根据这些状态绘制画面。
