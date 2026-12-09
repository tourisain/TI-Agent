/**
 * 区域截图：框选屏幕的一块 → 标注重点 → 插进对话。
 *
 * 为什么不用看屏那套：看屏是给模型后台看的（离屏、拼图、不抢焦点）；
 * 这里是人来框选 —— 覆盖层要置顶、要鼠标键盘，截完立刻把图放进输入框。
 *
 * 分工：canvas 只有渲染进程有，裁剪与画笔都在覆盖层里做；主进程只负责
 * 抓整屏图、开置顶透明窗、把交回来的 PNG 落成聊天附件。
 */
import { BrowserWindow, app, ipcMain, screen as electronScreen } from 'electron';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chatImageToken } from '../../shared/chat-input';
import type {
  ScreenRegionOverlayPayload,
  ScreenRegionOverlayState,
  ScreenRegionRect,
  ScreenRegionResult,
} from '../../shared/screen-region';
import { checkWorkspaceSender } from '../ipc';
import { stageChatMedia } from './media';
import { grabScreenToFile } from './screen-capture';

/** 覆盖层最长开着多久：用户可能离开窗口，僵住的覆盖层比报错更糟。 */
const OVERLAY_TIMEOUT_MS = 5 * 60 * 1000;
/** 屏幕坐标 → 图片像素的换算系数：图片宽度 ÷ 屏幕宽度（DIP）。 */
export function regionScale(imageWidth: number, displayWidth: number): number {
  if (displayWidth <= 0) return 1;
  return imageWidth / displayWidth;
}

/** 选区夹回图片范围：拖拽能拉出界，图片外没有像素可裁。 */
export function clampRegion(
  rect: ScreenRegionRect,
  size: { width: number; height: number },
): ScreenRegionRect {
  const x = Math.max(0, Math.min(rect.x, size.width));
  const y = Math.max(0, Math.min(rect.y, size.height));
  return {
    x,
    y,
    width: Math.max(0, Math.min(rect.x + rect.width, size.width) - x),
    height: Math.max(0, Math.min(rect.y + rect.height, size.height) - y),
  };
}

/** 截图文件名：带 .png 后缀才能被当成图片附件（附件分流只看扩展名）。 */
export function regionFileName(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `截图-${stamp}.png`;
}

/** PNG 头里的宽高：核对覆盖层交回来的图是不是选区那个大小。 */
export function pngSize(bytes: Buffer): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24) return null;
  for (let index = 0; index < signature.length; index += 1)
    if (bytes[index] !== signature[index]) return null;
  if (bytes.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** 正在跑的覆盖层：同时只允许一个。 */
let activeOverlay: BrowserWindow | null = null;
/** 覆盖层打开的时刻：用来判断这次框选是不是已经僵住了。 */
let overlayStartedAt = 0;
/** 超过这个时长还没交回结果，就当这次框选已经失效（比整体超时短得多，便于自愈）。 */
const STALE_OVERLAY_MS = 30_000;

/** 覆盖层之前的前台窗口：关掉覆盖层要把焦点还回去。 */
function foregroundWindow(): BrowserWindow | null {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed()) return focused;
  return BrowserWindow.getAllWindows().find((window) => !window.isDestroyed()) ?? null;
}

/**
 * 抓一张整屏底图（光标所在的显示器）。
 *
 * 用 PNG 而不是 JPEG：底图会被覆盖层裁完再编码成 PNG 交回来，底图先用有损压缩
 * 会把振铃留在最终截图里 —— 截代码与文字时一眼能看出来。一张 2560×1600 的 PNG
 * 约 800 KB，走进程内 IPC 不成问题，换来的是清晰的正文。
 */
async function captureBackdrop(): Promise<{
  image: string;
  width: number;
  height: number;
  display: Electron.Display;
} | null> {
  // 用光标所在的显示器：焦点在副屏上点截图，覆盖层却出现在主屏时，
  // 用户看到的是一块「没变化的屏幕」，会判定功能没反应。
  const display = electronScreen.getDisplayNearestPoint(electronScreen.getCursorScreenPoint());
  const bounds = display.bounds;
  // 窗口用 DIP、GDI+ 用物理像素：抓的时候按缩放倍数放大。原样传 DIP 数字，
  // 150% 屏上只能截到左上角三分之二，覆盖层再把它铺满 —— 就是「截图显示不全」。
  //
  // shortcut: 多显示器混合缩放时 x/y 也按本屏倍数放大，与系统物理排布会有偏移；
  // 要精确就按显示器物理排布换算原点。
  const scale = display.scaleFactor || 1;
  const physical = {
    x: Math.round(bounds.x * scale),
    y: Math.round(bounds.y * scale),
    width: Math.round(bounds.width * scale),
    height: Math.round(bounds.height * scale),
  };
  const dir = mkdtempSync(join(tmpdir(), 'ti-agent-region-'));
  const file = join(dir, 'backdrop.png');
  try {
    await grabScreenToFile(file, physical, 'png');
    const bytes = readFileSync(file);
    const size = pngSize(bytes);
    return {
      image: `data:image/png;base64,${bytes.toString('base64')}`,
      // 用图片自己的宽高：算出来的 2561 与真实 2560 差一像素，覆盖层会跟着拉伸一次。
      width: size?.width ?? physical.width,
      height: size?.height ?? physical.height,
      display,
    };
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 等覆盖层交回选区（null = 用户取消或超时）。 */
function waitForOverlay(
  overlay: BrowserWindow,
  state: ScreenRegionOverlayState,
): Promise<ScreenRegionOverlayPayload | null> {
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    const finish = (payload: ScreenRegionOverlayPayload | null) => {
      if (timer) clearTimeout(timer);
      ipcMain.removeHandler('screen-region:overlay-submit');
      ipcMain.removeAllListeners('screen-region:overlay-ready');
      ipcMain.removeAllListeners('screen-region:overlay-cancel');
      resolve(payload);
    };
    ipcMain.on('screen-region:overlay-ready', (event) => {
      if (event.sender !== overlay.webContents) return;
      overlay.webContents.send('screen-region:overlay-state', state);
    });
    ipcMain.handle('screen-region:overlay-submit', (event, payload: ScreenRegionOverlayPayload) => {
      if (event.sender !== overlay.webContents) return false;
      finish(payload);
      return true;
    });
    ipcMain.on('screen-region:overlay-cancel', (event) => {
      if (event.sender !== overlay.webContents) return;
      finish(null);
    });
    overlay.on('closed', () => finish(null));
    timer = setTimeout(() => finish(null), OVERLAY_TIMEOUT_MS);
  });
}

/**
 * 框选一张屏幕区域：开覆盖层 → 等用户框选标注 → 落成聊天图片。
 *
 * 取消返回 `{ ok: false }`（没有 error）：用户自己按的取消不是错误。
 */
export async function startRegionCapture(): Promise<ScreenRegionResult> {
  if (activeOverlay) {
    // 僵住的覆盖层不能永久占着这个功能：窗口不可见或已经超时，就丢掉重来，
    // 否则第一次出问题之后，之后每次点截图都只会得到「正在进行中」。
    const stale = Date.now() - overlayStartedAt > STALE_OVERLAY_MS;
    const lost = activeOverlay.isDestroyed() || !activeOverlay.isVisible();
    if (!stale && !lost) return { ok: false, error: '截图正在进行中。' };
    if (!activeOverlay.isDestroyed()) activeOverlay.destroy();
    activeOverlay = null;
  }
  const owner = foregroundWindow();
  let overlay: BrowserWindow | null = null;
  try {
    const shot = await captureBackdrop();
    if (!shot) return { ok: false, error: '没有拿到屏幕画面。' };
    const bounds = shot.display.bounds;
    const state: ScreenRegionOverlayState = {
      image: shot.image,
      imageWidth: shot.width,
      imageHeight: shot.height,
      scale: regionScale(shot.width, bounds.width),
    };
    overlay = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      show: false,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: join(__dirname, '../preload/screen-region-overlay.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    activeOverlay = overlay;
    overlayStartedAt = Date.now();
    // 先挂 IPC 再加载页面：页面里的 ready 可能早于加载完成，晚了这条消息就丢了。
    const submitted = waitForOverlay(overlay, state);
    const devUrl = !app.isPackaged ? process.env.TI_AGENT_DEV_URL : undefined;
    const loading = devUrl
      ? overlay.loadURL(`${devUrl}/features/screen-region/region-overlay.html`)
      : overlay.loadFile(join(__dirname, '../renderer/features/screen-region/region-overlay.html'));
    await loading;
    // 透明置顶窗在 Windows 上偶发 show() 之后仍不可见（窗口存在、页面 visibilityState 是 hidden、
    // 鼠标事件一个都收不到）。那一次框选就永远挂在那里，用户看到的只是「点了没反应」。
    // 这里依次抬最上层并用 showInactive 真正显示，再核对一次可见性。
    overlay.setAlwaysOnTop(true, 'screen-saver');
    overlay.showInactive();
    overlay.moveTop();
    await new Promise((resolve) => setTimeout(resolve, 60));
    if (!overlay.isVisible()) {
      overlay.show();
      overlay.moveTop();
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    if (!overlay.isVisible())
      return { ok: false, error: '覆盖层没能显示出来，请关掉全屏窗口后重试。' };
    const payload = await submitted;
    if (!payload) return { ok: false };
    const region = clampRegion(payload.region, { width: shot.width, height: shot.height });
    if (region.width < 1 || region.height < 1) return { ok: false, error: '选区太小。' };
    const bytes = Buffer.from(payload.png, 'base64');
    const size = pngSize(bytes);
    if (!size) return { ok: false, error: '截图数据不完整。' };
    if (size.width !== region.width || size.height !== region.height)
      return { ok: false, error: '截图尺寸和选区对不上。' };
    const view = stageChatMedia(regionFileName(), bytes);
    return { ok: true, token: chatImageToken(view.id, view.name), name: view.name };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (overlay && !overlay.isDestroyed()) {
      // 置顶是窗口状态：撤掉再关，别让它留在任务栏前面。
      overlay.setAlwaysOnTop(false);
      overlay.destroy();
    }
    activeOverlay = null;
    if (owner && !owner.isDestroyed()) {
      if (owner.isMinimized()) owner.restore();
      owner.focus();
    }
  }
}

/**
 * 主进程接线：挂上这个函数，聊天输入框的截图按钮才有 IPC 可用。
 *
 * IPC 跟着函数注册：模块被 import 时不碰 ipcMain（别的模块 import 这个文件时不该有副作用）。
 */
export function registerScreenRegionIpc(): void {
  ipcMain.removeHandler('screen-region:start');
  // 抓的是光标所在显示器的整屏，结果还会落成会话附件：只许主 frame 触发。
  ipcMain.handle('screen-region:start', (event) => {
    checkWorkspaceSender(event);
    return startRegionCapture();
  });
}
