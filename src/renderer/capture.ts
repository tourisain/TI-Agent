/**
 * 采集页：把屏幕变成模型看得见的分镜拼图。
 *
 * 跑在离屏窗口里（用户看不见、不抢焦点），拿 getDisplayMedia 的视频流，
 * 每秒算若干帧的变化分，只有真的变了才留帧；留够了就拼成一张图发给主进程。
 *
 * 为什么拼图在渲染进程做：canvas 只有渲染进程有，主进程没有 PNG 编码器，
 * 自己写一个等于白背一个库。
 *
 * 判定滞后一帧（尖峰要下一帧确认），所以判定返回时上一帧的画面还要在 ——
 * 画布用两张轮着画，判定取走的那张还没被覆盖。
 */
import {
  SCAN_H,
  SCAN_W,
  createFrameScorer,
  createFrameSelector,
  type FrameScorer,
  type FrameSelector,
} from '../shared/screen-frames';
import { fitRect, layoutSheet } from '../shared/screen-pack';
import {
  SCREEN_PACE,
  SCREEN_QUALITY,
  type CaptureCommand,
  type CaptureEvent,
  type ScreenSheet,
  type ScreenWatchOptions,
  type SheetFrameInfo,
} from '../shared/screen-watch';

interface CaptureBridge {
  send: (event: CaptureEvent) => void;
  onCommand: (listener: (command: CaptureCommand) => void) => () => void;
}

declare global {
  interface Window {
    tiCapture: CaptureBridge;
  }
}

const bridge = window.tiCapture;

/** 留下的一帧：画面 + 为什么留下。 */
interface KeptFrame {
  canvas: HTMLCanvasElement;
  time: number;
  score: number | null;
  reason: SheetFrameInfo['reason'];
}

interface Capture {
  options: ScreenWatchOptions;
  video: HTMLVideoElement;
  /** 视频流（摄像头/屏幕）；本地视频文件没有流。 */
  stream: MediaStream | null;
  scorer: FrameScorer;
  selector: FrameSelector<HTMLCanvasElement>;
  buffers: [HTMLCanvasElement, HTMLCanvasElement];
  bufferIndex: number;
  /** 上一帧的元信息（判定滞后一帧，返回的判定说的是上一帧）。 */
  previous: { time: number; score: number | null } | null;
  kept: KeptFrame[];
  startedAt: number;
  /** 抽帧定时器。 */
  timer: number | null;
  /** 首帧是否全黑（macOS 没给屏幕录制权限时会是黑帧）。 */
  black: boolean;
  /** 一共看了多少帧、最高变化分、最高变化格数：诊断用。 */
  scanned: number;
  maxScore: number;
  maxChanged: number;
  /** 上一张拼图：缓冲空时再发一次，peek 不用干等。 */
  lastSheet: ScreenSheet | null;
}

let capture: Capture | null = null;

/** 扫描网格：变化分只在这个尺度上算。 */
const scan = document.createElement('canvas');
scan.width = SCAN_W;
scan.height = SCAN_H;
const scanContext = scan.getContext('2d', { willReadFrequently: true });

function makeBuffer(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** 视频文件按扩展名给 MIME：Chromium 只认得 mp4/webm/ogg，别的一律播不了。 */
function mimeOf(path: string): string {
  const extension = path.toLowerCase().split('.').pop() ?? '';
  const known: Record<string, string> = {
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    ogv: 'video/ogg',
    ogg: 'video/ogg',
    mov: 'video/quicktime',
  };
  return known[extension] ?? 'video/mp4';
}

async function enumerateCameras(): Promise<MediaDeviceInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((device) => device.kind === 'videoinput');
}

async function acquireSource(
  options: ScreenWatchOptions,
  videoBytes?: ArrayBuffer,
): Promise<{ video: HTMLVideoElement; stream: MediaStream | null }> {
  if (options.source === 'video') {
    if (!videoBytes) throw new Error('capture page: video bytes missing');
    const url = URL.createObjectURL(new Blob([videoBytes], { type: mimeOf(options.path ?? '') }));
    const element = document.createElement('video');
    element.src = url;
    element.muted = true;
    element.playsInline = true;
    // 画面要留在页面上：Chromium 对不渲染的 <video> 会停掉解码。
    element.style.width = '320px';
    element.style.height = '200px';
    document.body.append(element);
    await element.play();
    return { video: element, stream: null };
  }
  if (options.source === 'camera') {
    // 先无条件要一次权限：拿到了才能列出设备并按序号挑。
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    const cameras = await enumerateCameras();
    const wanted = options.device === undefined ? undefined : cameras[options.device];
    if (wanted && wanted.deviceId) {
      const tracks = stream.getVideoTracks();
      if (tracks[0]?.getSettings().deviceId !== wanted.deviceId) {
        for (const track of tracks) track.stop();
        const picked = await navigator.mediaDevices.getUserMedia({
          video: { deviceId: wanted.deviceId },
          audio: false,
        });
        return { video: await attach(picked), stream: picked };
      }
    }
    return { video: await attach(stream), stream };
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
  return { video: await attach(stream), stream };
}

/** 把视频流挂到 video 元素上（Chromium 不会自动播）。 */
async function attach(stream: MediaStream): Promise<HTMLVideoElement> {
  const element = document.createElement('video');
  element.muted = true;
  element.playsInline = true;
  // 画面要留在页面上：Chromium 对不渲染的 <video> 会停掉解码。
  element.style.width = '320px';
  element.style.height = '200px';
  element.srcObject = stream;
  document.body.append(element);
  await element.play();
  return element;
}

/** 采集区域换算进视频画面：屏幕坐标 → 视频像素。 */
function cropRect(
  video: HTMLVideoElement,
  options: ScreenWatchOptions,
): { sx: number; sy: number; sw: number; sh: number } {
  const width = video.videoWidth || 1;
  const height = video.videoHeight || 1;
  const region = options.region;
  if (!region) return { sx: 0, sy: 0, sw: width, sh: height };
  const bounds = options.bounds ?? { x: 0, y: 0, width, height };
  const scaleX = width / Math.max(1, bounds.width);
  const scaleY = height / Math.max(1, bounds.height);
  const sx = (region.x - bounds.x) * scaleX;
  const sy = (region.y - bounds.y) * scaleY;
  const sw = region.width * scaleX;
  const sh = region.height * scaleY;
  // 裁剪框要落在画面里：区域给歪了也不能画到画布外。
  const x = Math.max(0, Math.min(sx, width - 1));
  const y = Math.max(0, Math.min(sy, height - 1));
  return {
    sx: x,
    sy: y,
    sw: Math.max(1, Math.min(sw, width - x)),
    sh: Math.max(1, Math.min(sh, height - y)),
  };
}

/** 首帧是不是全黑：macOS 没给屏幕录制权限时，拿到的就是黑帧。 */
function isBlack(data: Uint8ClampedArray): boolean {
  for (let index = 0; index < data.length; index += 4) {
    if (data[index]! > 8 || data[index + 1]! > 8 || data[index + 2]! > 8) return false;
  }
  return true;
}

function onFrame(current: Capture): void {
  const preset = SCREEN_QUALITY[current.options.quality];
  const video = current.video;
  if (!video.videoWidth || !video.videoHeight) return;
  const now = performance.now();

  const crop = cropRect(video, current.options);
  scanContext?.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, SCAN_W, SCAN_H);
  const data = scanContext?.getImageData(0, 0, SCAN_W, SCAN_H).data;
  if (!data) return;
  if (current.kept.length === 0 && current.previous === null) current.black = isBlack(data);

  const sample = current.scorer.sample(data, SCAN_W, SCAN_H);
  const time = (now - current.startedAt) / 1000;
  current.scanned += 1;
  if (sample.score !== null && sample.score > current.maxScore) current.maxScore = sample.score;
  if (sample.changed > current.maxChanged) current.maxChanged = sample.changed;

  // 两张画布轮着用：判定滞后一帧，被判定的上一帧不能被这一帧盖掉。
  const buffer = current.buffers[current.bufferIndex]!;
  const previousBuffer = current.buffers[1 - current.bufferIndex]!;
  // 留帧画布按格子大小缩放，但两边都不许超：区域很小的时候只按宽度缩放会算出几万像素高的画布。
  const maxWidth = preset.cellWidth;
  const maxHeight = Math.round(preset.cellWidth / 0.62);
  const scale = Math.min(maxWidth / Math.max(1, crop.sw), maxHeight / Math.max(1, crop.sh));
  buffer.width = Math.max(1, Math.round(crop.sw * scale));
  buffer.height = Math.max(1, Math.round(crop.sh * scale));
  buffer
    .getContext('2d')
    ?.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, buffer.width, buffer.height);

  const isFirst = sample.score === null;
  const decision = current.selector.push({
    time,
    score: sample.score,
    changed: sample.changed,
    hsv: sample.hsv,
    payload: buffer,
  });
  if (decision?.keep && decision.reason) {
    const frame: KeptFrame = isFirst
      ? { canvas: buffer, time, score: sample.score, reason: decision.reason }
      : {
          canvas: previousBuffer,
          time: current.previous?.time ?? time,
          score: current.previous?.score ?? null,
          reason: decision.reason,
        };
    current.kept.push(frame);
    // 硬切与攒够量都要立刻给模型看；兜底帧（画面一直没变）只进缓冲，不唤醒模型。
    if (decision.reason === 'cut' || decision.reason === 'cells' || decision.reason === 'mark')
      flushSheet(current);
    else if (current.kept.length >= preset.maxFrames) flushSheet(current);
  }
  current.previous = { time, score: sample.score };
  current.bufferIndex = 1 - current.bufferIndex;
}

/** 把留着的帧拼成一张图发给主进程。 */
function flushSheet(current: Capture, force = false): void {
  if (current.kept.length === 0) {
    // 缓冲空了（刚出过图、画面又一直没变）：把上一张再发一次，
    // 否则 peek 只能干等到超时。
    if (force && current.lastSheet) bridge.send({ type: 'sheet', sheet: current.lastSheet });
    return;
  }
  if (!force && current.kept.length < 2) return;
  const preset = SCREEN_QUALITY[current.options.quality];
  const frames = current.kept;
  current.kept = [];
  const columns = Math.ceil(Math.sqrt(frames.length));
  const rows = Math.ceil(frames.length / columns);
  const cellWidth = preset.cellWidth;
  const cellHeight = Math.round(cellWidth * 0.62);
  const sheet = makeBuffer(columns * cellWidth, rows * cellHeight);
  const context = sheet.getContext('2d');
  if (!context) return;
  context.fillStyle = '#101014';
  context.fillRect(0, 0, sheet.width, sheet.height);
  const layout = layoutSheet(frames.length, sheet.width, sheet.height);
  for (const cell of layout.cells) {
    const frame = frames[cell.index]!;
    const rect = fitRect(cell, frame.canvas.width, frame.canvas.height);
    context.drawImage(frame.canvas, rect.x, rect.y, rect.width, rect.height);
    // 序号角标：模型靠它知道哪一格在前。
    context.fillStyle = 'rgba(0,0,0,0.65)';
    context.fillRect(rect.x, rect.y, 26, 22);
    context.fillStyle = '#ffffff';
    context.font = '16px sans-serif';
    context.fillText(String(cell.index + 1), rect.x + 7, rect.y + 16);
  }
  const payload: ScreenSheet = {
    png: sheet.toDataURL('image/png'),
    width: sheet.width,
    height: sheet.height,
    frames: frames.map((frame) => ({
      time: Math.round(frame.time * 10) / 10,
      score: frame.score === null ? null : Math.round(frame.score * 10) / 10,
      reason: frame.reason,
    })),
    changed: frames.some(
      (frame) => frame.reason === 'cut' || frame.reason === 'cells' || frame.reason === 'mark',
    ),
    scanned: current.scanned,
    maxScore: Math.round(current.maxScore * 10) / 10,
    maxChanged: current.maxChanged,
  };
  current.lastSheet = payload;
  bridge.send({ type: 'sheet', sheet: payload });
}

async function startCapture(options: ScreenWatchOptions, videoBytes?: ArrayBuffer): Promise<void> {
  stopCapture(true);
  try {
    const { video, stream } = await acquireSource(options, videoBytes);
    const preset = SCREEN_QUALITY[options.quality];
    const current: Capture = {
      options,
      video,
      stream,
      scorer: createFrameScorer(),
      selector: createFrameSelector<HTMLCanvasElement>({
        fps: preset.fps,
        cutAbs: SCREEN_PACE[options.pace].cutAbs,
        cellCount: SCREEN_PACE[options.pace].cellCount,
      }),
      buffers: [
        makeBuffer(preset.cellWidth, Math.round(preset.cellWidth * 0.62)),
        makeBuffer(preset.cellWidth, Math.round(preset.cellWidth * 0.62)),
      ],
      bufferIndex: 0,
      previous: null,
      kept: [],
      startedAt: performance.now(),
      timer: null,
      black: false,
      scanned: 0,
      maxScore: 0,
      maxChanged: 0,
      lastSheet: null,
    };
    capture = current;
    // 「已启动」要等第一帧：画面多大、是不是全黑，都要第一帧才知道。
    let announced = false;
    // 抽帧用定时器，不用 requestVideoFrameCallback：
    // rVFC 要等页面合成才触发，而合成又要等有东西变化 —— 拿它当时钟会自己把自己锁死
    // （第一帧之后再也不回调）。定时器在离屏窗口里照常跑，实测 125ms 一跳不抖。
    const timer = window.setInterval(() => {
      if (capture !== current) return;
      onFrame(current);
      if (!announced) {
        announced = true;
        bridge.send({
          type: 'started',
          width: video.videoWidth,
          height: video.videoHeight,
          black: current.black,
        });
      }
    }, 1000 / preset.fps);
    current.timer = timer;
  } catch (error) {
    bridge.send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
}

function stopCapture(quiet = false): void {
  const current = capture;
  capture = null;
  if (!current) return;
  if (current.timer !== null) window.clearInterval(current.timer);
  for (const track of current.stream?.getTracks() ?? []) track.stop();
  current.video.pause();
  current.video.remove();
  // 收尾：最后一帧的判定在收尾时才给出。
  const decision = current.selector.flush();
  if (decision?.keep && decision.reason && current.previous) {
    current.kept.push({
      canvas: current.buffers[1 - current.bufferIndex]!,
      time: current.previous.time,
      score: current.previous.score,
      reason: decision.reason,
    });
  }
  flushSheet(current, true);
  if (!quiet) bridge.send({ type: 'stopped' });
}

async function reportDevices(): Promise<void> {
  const cameras: { id: string; label: string }[] = [];
  try {
    for (const camera of await enumerateCameras()) {
      cameras.push({ id: camera.deviceId, label: camera.label });
    }
  } catch {
    // 没有权限就列不出来：status 里如实留空。
  }
  bridge.send({ type: 'devices', cameras });
}

async function handleCommand(command: CaptureCommand): Promise<void> {
  if (command.type === 'start') {
    await startCapture(command.options, command.video);
    return;
  }
  if (command.type === 'stop') {
    stopCapture();
    return;
  }
  if (command.type === 'flush') {
    if (capture) flushSheet(capture, true);
    return;
  }
  if (command.type === 'devices') await reportDevices();
}

bridge.send({ type: 'ready' });
bridge.onCommand((command) => {
  void handleCommand(command);
});
