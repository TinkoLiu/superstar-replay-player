# @srp/core

巨星 SRP 录像的解析与播放核心。

## 主要功能

- `SRP`：解析录像、谱面、事件记录、音轨与结算数据，处理旧版格式及缺包音频对齐。
- `Player`：通过 Worker 解析文件，使用 Web Audio 解码与播放；支持暂停、跳转、切换事件流和音轨音量控制。
- `Chart`：计算谱面位置、目标音高、游标、能量及进唱提示等显示数据。
- `PercentScore`：计算播放器使用的百分制分数。
- `wav()`：将 `AudioBuffer` 导出为 16 位 PCM WAV。

## 录像版本

支持 `0x010D0006` / `0x010D0009`（2009 年旧版）、`0x01160010`、`0x01160011`。
旧版仅在内存中适配，不改写原录像；`header.bin` 导出仍保留原始头部。
这两个 2009 年版本使用明文辅助块及无校验字节的事件记录；辅助块仍检查校验和，事件仍检查长度与字段结构。
解析用的适配数据不是可保存回游戏的新版 SRP；未包含其他中间版本的转换。

## 使用方式

从 `@srp/core` 导入上述 API 和 `Replay`、`Score` 等类型；谱面计算也可从 `@srp/core/chart` 导入。

`Player` 的基本流程是 `load(file)` → `play()`，期间可调用 `pause()`、`seek(time)`、`select(index)` 和 `setVolume(index, value)`。使用结束后调用 `dispose()` 释放资源。

应用自行管理界面与渲染循环，通过 `time`、`score`、`state`、`meterState` 读取当前状态。播放时间跟随音频时钟，不依赖界面帧率。

`Player` 需要浏览器的 Worker 与 Web Audio 环境；当前单文件限制为 64 MiB。包直接导出 TypeScript 源码，供 Vite 等构建工具使用。

完整接口见 [src/index.ts](src/index.ts)，数据类型见 [src/types.ts](src/types.ts)。
