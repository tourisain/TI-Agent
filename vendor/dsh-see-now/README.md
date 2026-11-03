# dsh-see-now（Apache-2.0）

TI Agent 的「实时看屏」能力移植自 [SAOS-3624/dsh-see-now](https://github.com/SAOS-3624/dsh-see-now)
（Apache-2.0，Copyright 2026 SAOS-3624）。上游的 `LICENSE`（Apache-2.0 全文）与 `NOTICE`
随包分发在同目录下。

## 移植了什么

| 上游文件                        | 移植到 TI Agent                                        | 说明                                                                                |
| ------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `src/cuts.js`                   | `src/shared/screen-frames.ts`                          | 变化分（64×36 网格降采样 → HSV → 加权绝对差）与留帧的三条判据（地板 / 尖峰 / 积分） |
| `src/pack.js`                   | `src/shared/screen-pack.ts`                            | 分镜拼图的排布（近方形网格）与等比居中                                              |
| `src/pipeline.js`（`decide()`） | `src/shared/screen-frames.ts`（`createFrameSelector`） | 硬切 / 攒量 / 兜底三条判据与跨帧去重                                                |
| `src/runner.js`（`PACES`）      | `src/shared/screen-watch.ts`（`SCREEN_PACE`）          | 节奏档位：切点门槛与叫醒间隔                                                        |

## 做了什么改动

- **换掉了采集与编码**：上游用 ffmpeg 管道抓帧、自己手写 PNG 编码（`src/png.js`）。TI Agent
  用 Electron 的 `getDisplayMedia` 拿流、在渲染进程的 canvas 上抽帧与拼图，由 canvas 自带的
  PNG 编码出图 —— 因此没有引入任何新的依赖，也没有移植 `src/png.js`。
- **判据滞后一帧的写法不同**：上游在流水线里缓存前后帧，TI Agent 的 `createFrameSelector.push()`
  直接返回**上一帧**的判定（尖峰要下一帧才能确认）。
- **阈值与档位**：留帧的三条判据与上游一致；节奏档位（切点门槛 20 / 12 / 7，叫醒间隔
  30 / 15 / 8 秒）取自上游 `PACES`，并补上了上游没有的「质量档位」（采样帧率与单格大小）。
- **新增能力**：区域截取、摄像头与本地视频文件源、黑帧探针（macOS 未给屏幕录制权限时会是黑帧）、
  失败诊断（扫描帧数与最高变化分）。
- **去掉了上游没有的东西**：悬浮窗、语音（TI Agent 没有 TTS，聊天窗就是通路）。

## 许可要求

Apache-2.0 要求保留许可与版权声明、标注改动 —— 本目录的 `LICENSE-Apache-2.0.txt` 与 `NOTICE`
是上游原文，随应用分发；本文件即为改动说明。
