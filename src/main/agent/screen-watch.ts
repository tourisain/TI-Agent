/**
 * 看屏：把屏幕（或摄像头、本地视频）变成模型看得见的分镜拼图。
 *
 * 采集跑在离屏窗口里（offscreen）：用户看不见、不抢焦点、不占任务栏。
 * 主进程只收成品图 —— 判定（变化分、三条判据）与拼图都在采集页的 canvas 里做，
 * 因为 canvas 只有渲染进程有，主进程没有 PNG 编码器，自己写一个等于白背一个库。
 *
 * 思路来自 dsh-see-now（Apache-2.0，SAOS-3624/dsh-see-now）：按画面变化量留帧，
 * 静止画面几乎不花 token。
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  BrowserWindow,
  app,
  desktopCapturer,
  ipcMain,
  screen as electronScreen,
  session as electronSession,
  shell,
  systemPreferences,
} from 'electron';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { confirmAction } from './approval';
import { speak } from './speech';
import { wakeup } from './wakeup';
import { savedLocale, savedWatchPeek, savedWatchVoice } from '../settings/prefs';
import {
  describeWatchTarget,
  resolveWatchOptions,
  type ScreenWatchParams,
} from './screen-watch-options';
import {
  type CaptureEvent,
  SCREEN_PACE,
  type ScreenRect,
  type ScreenSheet,
  type ScreenWatchOptions,
  type ScreenWatchResult,
  type SheetFrameInfo,
} from '../../shared/screen-watch';

/** 视频文件的大小上限：整个文件要穿过 IPC 送进采集页。 */
const MAX_VIDEO_BYTES = 64 * 1024 * 1024;
/** 结果窗自动收起的时间（秒）：看一眼就走，不在屏幕上堆着。 */
const PEEK_AUTO_HIDE_SEC = 20;
/** 采集页启动与首帧的等待上限。 */
const START_TIMEOUT_MS = 20_000;
/** peek 时等一张拼图的上限（采集页拼一张只要几十毫秒，这个是兜底）。 */
const SHEET_TIMEOUT_MS = 5_000;

/**
 * 看屏结果窗：把模型看到的那张图与它说的话摆在一个置顶小窗里。
 *
 * 看屏是后台场景 —— 用户在干别的事，主窗口可能收在托盘里。这个窗永远置顶，
 * 看一眼就自己收起，不抢焦点也不在屏幕上堆着。
 */
let peekWindow: BrowserWindow | null = null;
let peekTimer: NodeJS.Timeout | null = null;

function showWatchResult(result: ScreenWatchResult): void {
  if (!savedWatchPeek()) return;
  if (!peekWindow || peekWindow.isDestroyed()) {
    // IPC 跟着窗口走：模块加载时不碰 ipcMain（别的模块 import 这个文件时不该有副作用）。
    ipcMain.handle('screen-peek:locale', () => savedLocale());
    ipcMain.on('screen-peek:close', (event) => {
      if (peekWindow && event.sender === peekWindow.webContents) peekWindow.close();
    });
    peekWindow = new BrowserWindow({
      width: 420,
      height: 480,
      frame: false,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      backgroundColor: '#f7f7f8',
      webPreferences: {
        preload: join(__dirname, '../preload/peek.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    peekWindow.on('closed', () => {
      ipcMain.removeHandler('screen-peek:locale');
      ipcMain.removeAllListeners('screen-peek:close');
      peekWindow = null;
    });
    void peekWindow.loadFile(join(__dirname, '../renderer/peek.html'));
  }
  const area = electronScreen.getPrimaryDisplay().workArea;
  peekWindow.setPosition(area.x + area.width - 420 - 16, area.y + area.height - 480 - 16);
  peekWindow.webContents.send('screen-peek:result', result);
  // 置顶但不抢焦点：用户正在做的事不该被这个窗打断。
  peekWindow.showInactive();
  if (peekTimer) clearTimeout(peekTimer);
  peekTimer = setTimeout(() => peekWindow?.hide(), PEEK_AUTO_HIDE_SEC * 1000);
}

/** 看屏这一轮的结论：弹结果窗，并按设置朗读。 */
export function reportWatchResult(result: ScreenWatchResult): void {
  showWatchResult(result);
  if (savedWatchVoice()) speak(result.text);
}

interface Watcher {
  sessionId: string;
  lastWakeAt: number;
  /** 被节流挡掉的拼图数：下次唤醒时一并告诉模型。 */
  dropped: number;
}

type StartOutcome =
  { ok: true; width: number; height: number; black: boolean } | { ok: false; message: string };

let captureWindow: BrowserWindow | null = null;
let captureReady: Promise<BrowserWindow> | null = null;
let currentOptions: ScreenWatchOptions | null = null;
let lastSheet: ScreenSheet | null = null;
let displayHandlerInstalled = false;
/** 采集页报上来的摄像头列表（没有摄像头授权时名字是空的）。 */
let cameras: { id: string; label: string }[] = [];
const watchers = new Map<string, Watcher>();
let sheetWaiters: ((sheet: ScreenSheet) => void)[] = [];
let startResolve: ((outcome: StartOutcome) => void) | null = null;

/** 这个 WebContents 是不是采集窗口：只有它能拿摄像头权限。 */
export function isCaptureContents(contents: unknown): boolean {
  return Boolean(
    captureWindow && !captureWindow.isDestroyed() && contents === captureWindow.webContents,
  );
}

function base64Of(dataUrl: string): string {
  const index = dataUrl.indexOf(',');
  return index < 0 ? dataUrl : dataUrl.slice(index + 1);
}

/** 拼图的文字说明：模型靠它读懂格子的时间顺序。 */
function describeSheet(sheet: ScreenSheet): string {
  const reasons: Record<SheetFrameInfo['reason'], string> = {
    start: '开始',
    cut: '画面突变',
    cells: '局部变化',
    mark: '持续变化',
    floor: '长时间没变化',
  };
  const parts = sheet.frames.map(
    (frame) =>
      `${frame.time.toFixed(1)}s（${reasons[frame.reason]}，变化分 ${frame.score ?? '—'}）`,
  );
  return `看屏拼图（按时间顺序，左上角有序号）：${parts.join('；')}。`;
}

/** 采集窗口：留着它是为了下一次 watch 不用重开。 */
function ensureCaptureWindow(): Promise<BrowserWindow> {
  if (captureReady) return captureReady;
  const window = new BrowserWindow({
    show: false,
    width: 1920,
    height: 1080,
    webPreferences: {
      preload: join(__dirname, '../preload/capture.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 离屏：窗口不画到屏幕上，也不占任务栏位置。
      offscreen: true,
    },
  });
  captureWindow = window;
  // 采集页靠定时器抽帧（隐藏窗口里 rAF 不跑），视频流本身按 30fps 送。
  window.webContents.setFrameRate(30);
  // 监听器跟着窗口走：模块加载时不碰 ipcMain（别的模块 import 这个文件时不该有副作用）。
  ipcMain.on('screen-watch:event', onCaptureEvent);
  window.on('closed', () => {
    ipcMain.removeListener('screen-watch:event', onCaptureEvent);
    if (captureWindow === window) {
      captureWindow = null;
      captureReady = null;
      currentOptions = null;
    }
  });
  captureReady = new Promise<BrowserWindow>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('采集页没有加载起来。')), START_TIMEOUT_MS);
    readyResolve = (value) => {
      clearTimeout(timer);
      resolve(value);
    };
  });
  const devUrl = !app.isPackaged ? process.env.TI_AGENT_DEV_URL : undefined;
  const loading = devUrl
    ? window.loadURL(`${devUrl}/capture.html`)
    : window.loadFile(join(__dirname, '../renderer/capture.html'));
  void loading.catch((error) => {
    console.error('[screen-watch] 采集页加载失败', error);
  });
  return captureReady;
}

let readyResolve: ((window: BrowserWindow) => void) | null = null;

/** 显示器列表：按序号给模型选。 */
async function displaySources(): Promise<Electron.DesktopCapturerSource[]> {
  return desktopCapturer.getSources({ types: ['screen'] });
}

/** 显示器在屏幕坐标里的位置：区域是屏幕坐标，要换算进画面里。 */
function displayBounds(displayId: string): ScreenRect | undefined {
  for (const display of electronScreen.getAllDisplays()) {
    if (String(display.id) === displayId) {
      const box = display.bounds;
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    }
  }
  return undefined;
}

/** 屏幕采集的授权处理器：用户选不了，我们按序号替他选。 */
function installDisplayHandler(): void {
  if (displayHandlerInstalled) return;
  displayHandlerInstalled = true;
  electronSession.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      void (async () => {
        const list = await displaySources();
        const chosen = list[currentOptions?.device ?? 0] ?? list[0];
        if (!chosen) {
          callback({});
          return;
        }
        callback({ video: chosen });
      })();
    },
    { useSystemPicker: false },
  );
}

/** 起一次采集：等采集页真的送来了第一帧才算成功。 */
async function startCapture(
  options: ScreenWatchOptions,
  videoBytes?: ArrayBuffer,
): Promise<StartOutcome> {
  installDisplayHandler();
  const window = await ensureCaptureWindow();
  currentOptions = options;
  const outcome = new Promise<StartOutcome>((resolve) => {
    const timer = setTimeout(() => {
      startResolve = null;
      resolve({ ok: false, message: '采集页没有回应（启动超时）。' });
    }, START_TIMEOUT_MS);
    startResolve = (result) => {
      clearTimeout(timer);
      startResolve = null;
      resolve(result);
    };
  });
  window.webContents.send('screen-watch:command', { type: 'start', options, video: videoBytes });
  return outcome;
}

function stopCapture(): void {
  const window = captureWindow;
  captureWindow = null;
  captureReady = null;
  currentOptions = null;
  lastSheet = null;
  if (window && !window.isDestroyed()) window.destroy();
}

/** 要一张现在的画面：让采集页把缓冲里的帧拼出来。 */
function requestSheet(): Promise<ScreenSheet | null> {
  if (!captureWindow || captureWindow.isDestroyed()) return Promise.resolve(lastSheet);
  return new Promise((resolve) => {
    const waiter = (sheet: ScreenSheet) => {
      clearTimeout(timer);
      sheetWaiters = sheetWaiters.filter((item) => item !== waiter);
      resolve(sheet);
    };
    const timer = setTimeout(() => {
      sheetWaiters = sheetWaiters.filter((item) => item !== waiter);
      resolve(lastSheet);
    }, SHEET_TIMEOUT_MS);
    sheetWaiters.push(waiter);
    captureWindow?.webContents.send('screen-watch:command', { type: 'flush' });
  });
}

/** 画面变了就把模型叫醒。 */
async function notifyWatchers(sheet: ScreenSheet): Promise<void> {
  // 全是兜底帧说明画面一直没动，没必要为此叫醒模型。
  if (!sheet.changed) return;
  const now = Date.now();
  // 叫醒的间隔跟着节奏档位走：画面抖一下就叫醒模型太吵。
  const gapMs = SCREEN_PACE[currentOptions?.pace ?? 'normal'].wakeGapSec * 1000;
  for (const watcher of [...watchers.values()]) {
    if (now - watcher.lastWakeAt < gapMs) {
      watcher.dropped += 1;
      continue;
    }
    watcher.lastWakeAt = now;
    try {
      await wakeup(watcher.sessionId, {
        customType: 'screen-watch',
        content: [
          { type: 'text', text: describeSheet(sheet) },
          { type: 'image', data: base64Of(sheet.png), mimeType: 'image/png' },
        ],
        details: {
          frames: sheet.frames,
          dropped: watcher.dropped,
          source: currentOptions?.source ?? 'screen',
        },
      });
      watcher.dropped = 0;
    } catch (error) {
      // 会话没了就别再叫了。
      watchers.delete(watcher.sessionId);
      console.error('[screen-watch] 唤醒失败', error);
    }
  }
}

/** 采集页发来的事件。只认采集窗口自己发出来的。 */
function onCaptureEvent(event: Electron.IpcMainEvent, payload: CaptureEvent): void {
  if (!captureWindow || event.sender !== captureWindow.webContents) return;
  if (payload.type === 'ready') {
    readyResolve?.(captureWindow);
    readyResolve = null;
    return;
  }
  if (payload.type === 'started') {
    startResolve?.({
      ok: true,
      width: payload.width,
      height: payload.height,
      black: payload.black,
    });
    return;
  }
  if (payload.type === 'error') {
    startResolve?.({ ok: false, message: payload.message });
    return;
  }
  if (payload.type === 'sheet') {
    lastSheet = payload.sheet;
    const waiters = sheetWaiters;
    sheetWaiters = [];
    for (const waiter of waiters) waiter(payload.sheet);
    void notifyWatchers(payload.sheet);
  }
}

/** 视频文件要整个送进采集页：先在主进程读出来，顺手把大小与类型卡住。 */
function readVideoFile(path: string): ArrayBuffer | { error: string } {
  if (!existsSync(path)) return { error: '视频文件不存在。' };
  const stat = statSync(path);
  if (!stat.isFile()) return { error: 'path 不是一个文件。' };
  if (stat.size > MAX_VIDEO_BYTES)
    return { error: `视频文件太大（${Math.round(stat.size / 1048576)}MB），上限 64MB。` };
  const buffer = readFileSync(path);
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
}

async function doWatch(sessionId: string, params: ScreenWatchParams): Promise<string> {
  const resolved = resolveWatchOptions(params);
  if ('error' in resolved) return resolved.error;
  const options = resolved;
  if (options.source === 'camera' && process.platform === 'darwin') {
    const status = systemPreferences.getMediaAccessStatus('camera');
    if (status !== 'granted' && !(await systemPreferences.askForMediaAccess('camera')))
      return '没有拿到摄像头权限。';
  }
  if (options.source === 'screen') {
    // 显示器边界要跟着走：区域是屏幕坐标，画面是显示器自己的分辨率。
    const list = await displaySources();
    const chosen = list[options.device ?? 0];
    if (!chosen)
      return `没有第 ${(options.device ?? 0) + 1} 块显示器（status 里列出来的才是可用的）。`;
    const bounds = displayBounds(chosen.display_id);
    if (bounds) options.bounds = bounds;
  }
  // 授权闸门：画面会随请求发给模型服务商，屏幕上有什么用户得能决定。
  await confirmAction(sessionId, { kind: 'screen', target: describeWatchTarget(options) });

  let videoBytes: ArrayBuffer | undefined;
  if (options.source === 'video' && options.path) {
    const read = readVideoFile(options.path);
    if ('error' in read) return read.error;
    videoBytes = read;
  }

  const same =
    currentOptions &&
    JSON.stringify(currentOptions) === JSON.stringify(options) &&
    captureWindow &&
    !captureWindow.isDestroyed();
  const outcome: StartOutcome = same
    ? { ok: true, width: 0, height: 0, black: false }
    : await startCapture(options, videoBytes);
  if (!outcome.ok) return outcome.message;
  watchers.set(sessionId, { sessionId, lastWakeAt: 0, dropped: 0 });
  if (outcome.black) {
    if (process.platform === 'darwin') {
      // macOS 没给屏幕录制权限时拿到的就是黑帧：直接把系统设置的那一页打开，
      // 用户在那儿给 TI Agent 打勾就行（改完要重启应用）。
      void shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      );
    }
    return (
      `看屏已经跑起来了，但第一帧是全黑的。` +
      (process.platform === 'darwin'
        ? '已经打开系统设置的「屏幕录制」那一页：给 TI Agent 打勾后重启应用即可。'
        : 'Windows 上一般是被遮挡或显示器在休眠。')
    );
  }
  return `开始看屏：${describeWatchTarget(options)}，质量档位 ${options.quality}，节奏 ${options.pace}。画面有变化时会自动发给你。`;
}

export function createScreenWatchTool(sessionId?: string | null): ToolDefinition {
  return {
    name: 'screen_watch',
    label: 'screen_watch',
    description:
      '实时看屏：把屏幕变成模型看得见的分镜拼图，只有画面真的变了才发过来，静止画面几乎不花 token。' +
      'action=watch 开始看屏（画面变了会主动发给你）；action=peek 立刻给一张当前画面；' +
      'action=stop 停止；action=status 看当前状态与可用显示器。' +
      'source=screen 整块屏幕、camera 摄像头、video 本地视频文件；region 只看一小块；quality 调质量档位；pace 调节奏。' +
      '桌面上的小变化（终端多打一行字）整屏变化分看不出来，用 pace="fine" 或只看一小块 region。' +
      '只有支持视觉的模型看得懂画面；不支持就改用 screen_capture 或控件树。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['watch', 'peek', 'stop', 'status'],
          description: '要做什么',
        },
        source: {
          type: 'string',
          enum: ['screen', 'camera', 'video'],
          description: '画面来源（默认 screen）',
        },
        display: {
          type: 'integer',
          minimum: 0,
          description: '第几块显示器（0 起，source=screen 时用）',
        },
        camera: {
          type: 'integer',
          minimum: 0,
          description: '第几个摄像头（0 起，source=camera 时用）',
        },
        path: {
          type: 'string',
          description:
            '本地视频文件的绝对路径（source=video 时必填，Chromium 只认得 mp4/webm/ogg）',
        },
        region: {
          type: 'object',
          description: '只看这一块（屏幕坐标）',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number' },
            height: { type: 'number' },
          },
          required: ['x', 'y', 'width', 'height'],
          additionalProperties: false,
        },
        quality: {
          type: 'string',
          enum: ['low', 'medium', 'high'],
          description: '质量档位：采样帧率与单格大小（默认 medium）',
        },
        pace: {
          type: 'string',
          enum: ['calm', 'normal', 'dense', 'fine'],
          description:
            '节奏档位：多久算换了一次画面、多久叫醒一次。' +
            '用户说「太密了/省点钱/慢一点」用 calm；说「漏了/太迟钝」用 dense。',
        },
      },
      required: ['action'],
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: ScreenWatchParams) => {
      const action = params.action;
      if (action !== 'watch' && action !== 'peek' && action !== 'stop' && action !== 'status')
        return {
          content: [
            { type: 'text' as const, text: 'action 只能是 watch / peek / stop / status。' },
          ],
          details: undefined,
        };
      if (!sessionId)
        return {
          content: [{ type: 'text' as const, text: '看屏需要一个会话。' }],
          details: undefined,
        };
      try {
        if (action === 'watch') {
          const message = await doWatch(sessionId, params);
          return { content: [{ type: 'text' as const, text: message }], details: undefined };
        }
        if (action === 'stop') {
          const existed = watchers.delete(sessionId);
          if (watchers.size === 0) stopCapture();
          return {
            content: [
              {
                type: 'text' as const,
                text: existed ? '看屏已停止。' : '本来就没在看屏。',
              },
            ],
            details: undefined,
          };
        }
        if (action === 'peek') {
          if (!captureWindow || captureWindow.isDestroyed())
            return {
              content: [{ type: 'text' as const, text: '还没在看屏，先 screen_watch watch。' }],
              details: undefined,
            };
          await confirmAction(sessionId, { kind: 'screen', target: '实时看屏：当前画面' });
          const sheet = await requestSheet();
          if (!sheet)
            return {
              content: [{ type: 'text' as const, text: '没能拿到画面。' }],
              details: undefined,
            };
          return {
            content: [
              { type: 'text' as const, text: describeSheet(sheet) },
              { type: 'image' as const, data: base64Of(sheet.png), mimeType: 'image/png' },
            ],
            details: undefined,
          };
        }
        // status
        const displays = await displaySources();
        const lines = [
          captureWindow && !captureWindow.isDestroyed() && currentOptions
            ? `正在看屏：${describeWatchTarget(currentOptions)}，质量档位 ${currentOptions.quality}，节奏 ${currentOptions.pace}`
            : '没有在采集。',
          `在看屏的会话：${watchers.size} 个`,
          lastSheet
            ? `最近一张拼图：${lastSheet.frames.length} 帧，累计看了 ${lastSheet.scanned} 帧，最高变化分 ${lastSheet.maxScore}` +
              '（最高分远低于 12 说明画面变化太小，可以改看局部区域或用 pace=dense）'
            : '还没有拼图。',
          `显示器：${displays.map((source, index) => `${index} = ${source.name}`).join('；')}`,
          cameras.length
            ? `摄像头：${cameras.map((camera, index) => `${index} = ${camera.label || '（未授权，看不到名字）'}`).join('；')}`
            : '摄像头：还没有列出来（摄像头要授权后才认得出名字）。',
        ];
        return { content: [{ type: 'text' as const, text: lines.join('\n') }], details: undefined };
      } catch (error) {
        return {
          content: [
            {
              type: 'text' as const,
              text: error instanceof Error ? error.message : String(error),
            },
          ],
          details: undefined,
        };
      }
    },
  };
}
