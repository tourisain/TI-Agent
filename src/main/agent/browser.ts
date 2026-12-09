/**
 * 内置浏览器：模型能看页面、点按钮、填字、按键、截图。
 *
 * 用 Electron 自带的 WebContentsView，不引 Playwright / Puppeteer / Lightpanda ——
 * 那些都要额外带一份浏览器二进制，而 Electron 本来就是浏览器。
 *
 * 动作模型与 browser-use（120k★）、chrome-devtools-mcp（55k★）一个路子：
 * 先把页面里的可交互元素列成一张**带编号**的清单，模型说「点 3」就点第 3 个。
 * 编号靠往元素上写一个标记属性实现（`data-ti-agent`），页面挪了也不会点错人。
 */
import { BrowserWindow, WebContentsView, app, ipcMain, nativeImage, shell } from 'electron';
import { statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { confirmAction } from './approval';
import { offlineMode } from './offline';
import { onTaskStatus } from './task-status';
import { startExternalChrome, type ExternalChrome } from './external-chrome';
import { savedIcon } from '../settings/prefs';
import {
  EXTRACT_SCRIPT,
  activeTargetScript,
  clickScript,
  fillScript,
  focusScript,
  settleScript,
  uploadTargetScript,
  waitScript,
  type BrowserPage,
  type FillStatus,
} from '../../shared/browser-page';

const WINDOW_WIDTH = 1080;
const WINDOW_HEIGHT = 760;
/** 地址栏的高度：浏览器视图摆在它下面。 */
const BAR_HEIGHT = 44;

let window: BrowserWindow | null = null;
let view: WebContentsView | null = null;

/** 外部 Chrome：接上之后所有动作都发给它，内置窗口不再参与。 */
let external: ExternalChrome | null = null;

/**
 * Agent 正在操作浏览器时，页面四周亮起蓝色呼吸光。
 *
 * 用注入样式实现（不碰页面自己的脚本）：一圈跟着呼吸的内阴影，
 * 告诉用户「它在忙，别急着点」。轮末或停止时熄灭。
 */
const GLOW_CSS = [
  'html::after {',
  "  content: '';",
  '  position: fixed;',
  '  inset: 0;',
  '  pointer-events: none;',
  '  z-index: 2147483647;',
  '  box-shadow: inset 0 0 26px 6px rgba(59, 130, 246, 0.5);',
  '  animation: ti-agent-busy 1.6s ease-in-out infinite;',
  '}',
  '@keyframes ti-agent-busy {',
  '  0%, 100% { opacity: 0.35; }',
  '  50% { opacity: 1; }',
  '}',
].join('\n');

/** 注入样式的句柄：用来在结束时撤掉。 */
let glowKey: string | null = null;

/** 呼吸光的开关。页面关了就当没开过。 */
async function setAgentGlow(active: boolean): Promise<void> {
  if (!view || view.webContents.isDestroyed()) return;
  if (active) {
    if (glowKey) return;
    try {
      glowKey = await view.webContents.insertCSS(GLOW_CSS);
    } catch {
      glowKey = null;
    }
    return;
  }
  if (!glowKey) return;
  const key = glowKey;
  glowKey = null;
  try {
    await view.webContents.removeInsertedCSS(key);
  } catch {
    // 页面已经关了：样式跟着页面一起没了。
  }
}

/** 捏合缩放：触控板捏合在 Chromium 里就是 ctrl+滚轮。 */
const ZOOM_STEP = 0.1;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;

function zoomBy(delta: number): void {
  if (!view || view.webContents.isDestroyed()) return;
  const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, view.webContents.getZoomFactor() + delta));
  view.webContents.setZoomFactor(next);
}

function viewBounds(): { x: number; y: number; width: number; height: number } {
  const content = window?.getContentBounds();
  return {
    x: 0,
    y: BAR_HEIGHT,
    width: content?.width ?? WINDOW_WIDTH,
    height: Math.max(120, (content?.height ?? WINDOW_HEIGHT) - BAR_HEIGHT),
  };
}

/** 开着就把页面状态推给地址栏（url、标题、能不能后退）。 */
function publishState(): void {
  if (!window || window.isDestroyed() || !view) return;
  window.webContents.send('browser:state', {
    url: view.webContents.getURL(),
    title: view.webContents.getTitle(),
    canGoBack: view.webContents.navigationHistory.canGoBack(),
  });
}

/** 打开（或复用）浏览器窗口。 */
function ensureWindow(): BrowserWindow {
  if (window && !window.isDestroyed()) return window;
  window = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    minWidth: 640,
    minHeight: 420,
    title: 'TI Agent 浏览器',
    // 任务栏条目要用应用自己的图标：开发态跑的是 electron.exe，默认图标是 Electron 的。
    icon: nativeImage.createFromPath(
      join(app.getAppPath(), 'assets', `TI_Agent_${savedIcon()}_bg.png`),
    ),
    webPreferences: {
      preload: join(__dirname, '../preload/browser.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  view = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 目标网页不该拿到我们应用的能力：不给 preload。
    },
  });
  window.contentView.addChildView(view);
  view.setBounds(viewBounds());
  window.on('resize', () => view?.setBounds(viewBounds()));
  window.on('closed', () => {
    // 调试通道挂在这个页面上（上传与组合键走它）：窗口没了就脱开，别留着。
    if (view && !view.webContents.isDestroyed() && view.webContents.debugger.isAttached())
      view.webContents.debugger.detach();
    window = null;
    view = null;
  });
  void window.loadFile(join(__dirname, '../renderer/browser.html'));
  // 页面里的 window.open / target=_blank：就在这个视图里继续开。
  // 交给 Electron 默认处理会弹出一个没有地址栏、Agent 也操作不到的裸窗口。
  view.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void view?.webContents.loadURL(url);
    return { action: 'deny' };
  });
  // 导航会丢注入样式：insertCSS 的句柄在页面换掉后也不再生效，先清掉，
  // 否则下一次 setAgentGlow(true) 会以为光还在而不注入。
  view.webContents.on('did-navigate', () => {
    glowKey = null;
    publishState();
  });
  view.webContents.on('page-title-updated', publishState);
  // 捏合缩放与 ctrl+滚轮：Chromium 在 Electron 里不替子视图做这件事。
  view.webContents.on('input-event', (event, input) => {
    const wheel = input as { type: string; modifiers?: string[]; deltaY?: number };
    if (wheel.type !== 'mouseWheel' || !(wheel.modifiers ?? []).includes('control')) return;
    event.preventDefault();
    zoomBy((wheel.deltaY ?? 0) < 0 ? ZOOM_STEP : -ZOOM_STEP);
  });
  view.webContents.on('before-input-event', (_event, input) => {
    if (input.type !== 'keyDown' || !input.modifiers.includes('control')) return;
    if (input.key === '+' || input.key === '=') zoomBy(ZOOM_STEP);
    else if (input.key === '-') zoomBy(-ZOOM_STEP);
    else if (input.key === '0') view?.webContents.setZoomFactor(1);
  });
  return window;
}

/** 让用户在系统浏览器里打开当前页。 */
export function openInSystemBrowser(url: string): void {
  // 只放行 http(s)：视图若被导航到自定义协议，交给系统就等于让它去执行。
  if (!/^https?:\/\//i.test(url)) return;
  void shell.openExternal(url);
}

/** 地址栏那几个按钮的 IPC。 */
export function registerBrowserIpc(): void {
  // 轮末熄灭：Agent 不在这一轮里操作浏览器了，光就该灭。
  onTaskStatus((status) => {
    if (status.state !== 'running') void setAgentGlow(false);
  });
  ipcMain.on('browser:navigate', (_event, url: unknown) => {
    const value = String(url ?? '').trim();
    if (!value) return;
    ensureWindow();
    void view!.webContents.loadURL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  });
  ipcMain.on('browser:back', () => {
    if (view?.webContents.navigationHistory.canGoBack())
      view.webContents.navigationHistory.goBack();
  });
  ipcMain.on('browser:forward', () => {
    if (view?.webContents.navigationHistory.canGoForward())
      view.webContents.navigationHistory.goForward();
  });
  ipcMain.on('browser:reload', () => view?.webContents.reload());
  ipcMain.on('browser:open-external', () => {
    const url = view?.webContents.getURL();
    if (url) openInSystemBrowser(url);
  });
}

/** 在页面里跑脚本：内置浏览器与外部 Chrome 各自走自己的通道。 */
async function evaluateInPage<T>(script: string): Promise<T> {
  if (external) return external.evaluate<T>(script);
  return (await view!.webContents.executeJavaScript(script)) as T;
}

async function readPage(): Promise<BrowserPage> {
  if (external) return external.evaluate<BrowserPage>(EXTRACT_SCRIPT);
  ensureWindow();
  const page = (await view!.webContents.executeJavaScript(EXTRACT_SCRIPT)) as BrowserPage;
  publishState();
  return page;
}

/** 点击/按键之后等页面安静的上限：超过就如实说「还没安静」，由模型决定要不要再 wait。 */
const SETTLE_TIMEOUT_MS = 5_000;
/** 显式 wait 的上限：等文字/元素出现，等不到就说等不到。 */
const WAIT_TIMEOUT_MS = 10_000;

/**
 * 等页面自己安静下来：点完链接会导航（脚本上下文被销毁，executeJavaScript 当场 reject），
 * 那种情况先等这一页加载完再读。
 */
async function waitForSettle(timeoutMs = SETTLE_TIMEOUT_MS): Promise<'settled' | 'timeout'> {
  if (external) return waitExternalSettle(external, timeoutMs);
  const contents = view!.webContents;
  try {
    const result = (await contents.executeJavaScript(settleScript(timeoutMs))) as string;
    return result === 'settled' ? 'settled' : 'timeout';
  } catch {
    // 点击触发了导航：等新页面加载完。加载超时也继续 —— 至少比固定等 800ms 更接近真相。
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        contents.off('did-finish-load', done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      contents.once('did-finish-load', done);
    });
    return 'settled';
  }
}

/** 外部 Chrome 的安静等待：导航会打断脚本上下文，那时改成轮询新文档的 readyState。 */
async function waitExternalSettle(
  page: ExternalChrome,
  timeoutMs: number,
): Promise<'settled' | 'timeout'> {
  try {
    const result = await page.evaluate<string>(settleScript(timeoutMs));
    return result === 'settled' ? 'settled' : 'timeout';
  } catch {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const state = await page.evaluate<string>('document.readyState').catch(() => 'loading');
      if (state === 'complete') return 'settled';
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return 'timeout';
  }
}

/** 截图的长边上限：主流视觉模型的可读尺寸都在 1568px 以内，再大只是白花 token 与内存。 */
export const SHOT_MAX_EDGE = 1568;
/** 缩放后的 JPEG 质量：截图是给人看结构的，80 足够且体积只有 PNG 的几分之一。 */
export const SHOT_JPEG_QUALITY = 80;

/** 等比缩到长边不超过上限；本来就够小就返回 null（调用方原样用 PNG，不改变现有行为）。 */
export function fitShotSize(
  width: number,
  height: number,
  maxEdge = SHOT_MAX_EDGE,
): { width: number; height: number } | null {
  const longest = Math.max(width, height);
  if (longest <= 0 || longest <= maxEdge) return null;
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** 截当前页：模型要「看一眼」时用。 */
async function screenshotContent(): Promise<{ type: 'image'; data: string; mimeType: string }[]> {
  if (external) {
    const shot = await external.screenshot();
    return [{ type: 'image' as const, data: shot.data, mimeType: shot.mimeType }];
  }
  if (!view) return [];
  const image = await view.webContents.capturePage();
  const size = image.getSize();
  const fitted = fitShotSize(size.width, size.height);
  // 整页截图在 4K 上就是几十 MB 的位图：转 base64 再进请求会把内存和上下文一起顶满。
  // 超限才缩放并压成 JPEG；小图仍走原来的 PNG，行为不变。
  if (!fitted)
    return [
      { type: 'image' as const, data: image.toPNG().toString('base64'), mimeType: 'image/png' },
    ];
  const small = image.resize({ ...fitted, quality: 'good' });
  return [
    {
      type: 'image' as const,
      data: small.toJPEG(SHOT_JPEG_QUALITY).toString('base64'),
      mimeType: 'image/jpeg',
    },
  ];
}

/** 把页面读成模型看得懂的一段文字。 */
export function describePage(page: BrowserPage): string {
  const elements = page.elements
    .map((element) => {
      const hint = element.hint ? ` (${element.hint})` : '';
      return `${element.index}: ${element.kind} 「${element.name}」${hint}`;
    })
    .join('\n');
  return [
    `标题：${page.title}`,
    `网址：${page.url}`,
    `正文：\n${page.text || '（空）'}`,
    `可交互元素（编号：类型 「名字」）：\n${elements || '（没有）'}`,
  ].join('\n\n');
}

/** 一次按键的 CDP 描述：key / code / 虚拟键码 / 修饰键都给全，
 *  页面里 e.key、e.code、e.ctrlKey 才与真键盘一致。 */
export interface KeySpec {
  key: string;
  code: string;
  keyCode: number;
  /** CDP 位掩码：Alt 1、Ctrl 2、Meta 4、Shift 8。 */
  modifiers: number;
  /** 要插入的字符；组合键不给（否则 Ctrl+A 会同时打出一个 a）。 */
  text?: string;
}

/** 特殊键：DOM key、DOM code、Windows 虚拟键码、要插入的字符。 */
const SPECIAL_KEYS: Record<string, [key: string, code: string, keyCode: number, text?: string]> = {
  enter: ['Enter', 'Enter', 13, '\r'],
  tab: ['Tab', 'Tab', 9],
  escape: ['Escape', 'Escape', 27],
  backspace: ['Backspace', 'Backspace', 8],
  delete: ['Delete', 'Delete', 46],
  arrowup: ['ArrowUp', 'ArrowUp', 38],
  arrowdown: ['ArrowDown', 'ArrowDown', 40],
  arrowleft: ['ArrowLeft', 'ArrowLeft', 37],
  arrowright: ['ArrowRight', 'ArrowRight', 39],
  space: [' ', 'Space', 32, ' '],
  home: ['Home', 'Home', 36],
  end: ['End', 'End', 35],
  pageup: ['PageUp', 'PageUp', 33],
  pagedown: ['PageDown', 'PageDown', 34],
  insert: ['Insert', 'Insert', 45],
};

/** 修饰键别名 → CDP 位掩码。 */
const MODIFIERS: Record<string, number> = {
  ctrl: 2,
  control: 2,
  shift: 8,
  alt: 1,
  option: 1,
  meta: 4,
  cmd: 4,
  command: 4,
  win: 4,
  super: 4,
};

/** 把「Control+Shift+A」翻成能发出去的按键；认不出的键名返回 null（不静默退化成「只打一个字符」）。 */
export function keySpec(input: string): KeySpec | null {
  const parts = input.split('+').map((part) => part.trim());
  const name = parts.pop() ?? '';
  // 键名本身为空（比如只给了「+」）：按住加号这种极少见，交给 type 去写字符。
  if (!name) return null;
  let modifiers = 0;
  for (const part of parts) {
    const bit = MODIFIERS[part.toLowerCase()];
    // 认不出的修饰键要报错：静默忽略会把 Control+X 悄悄变成只打一个 x。
    if (!bit) return null;
    modifiers |= bit;
  }
  const special = SPECIAL_KEYS[name.toLowerCase()];
  if (special) {
    const [key, code, keyCode, text] = special;
    // 组合键不插字符：Ctrl+Enter 不该顺手把回车打进去。
    return { key, code, keyCode, modifiers, text: modifiers & 7 ? undefined : text };
  }
  if (name.length !== 1) return null;
  const letter = /[a-z]/i.test(name);
  const shifted = Boolean(modifiers & 8) && letter;
  const key = shifted ? name.toUpperCase() : name;
  return {
    key,
    code: letter ? 'Key' + key.toUpperCase() : /[0-9]/.test(name) ? 'Digit' + name : '',
    keyCode: /[ -~]/.test(name) ? name.toUpperCase().charCodeAt(0) : 0,
    modifiers,
    // shortcut: 只翻字母大小写；Shift+1 这种要打出 ! 的组合请直接用 type 写字符。
    text: modifiers & 7 ? undefined : key,
  };
}

/** 页面里的 CDP 会话：上传与组合键只有这条通道能走，Electron 没有等价 API。
 *  shortcut: 挂着调试器期间这个页面不进 BFCache；关窗时脱开。 */
async function pageDebugger(contents: Electron.WebContents): Promise<Electron.Debugger> {
  const session = contents.debugger;
  if (session.isAttached()) return session;
  try {
    session.attach('1.3');
  } catch (error) {
    throw new Error(
      `打不开页面的调试通道：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return session;
}

/** 一条 CDP 命令：内置浏览器走 debugger，外部 Chrome 走 WebSocket，结果形状一致。 */
async function pageCommand(
  method: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (external) return external.command(method, params);
  const session = await pageDebugger(view!.webContents);
  return (await session.sendCommand(method, params)) as Record<string, unknown>;
}

/** 发按键：sendInputEvent 只认键名，带修饰键的组合键页面收不到。 */
async function pressKey(spec: KeySpec): Promise<void> {
  const base = {
    key: spec.key,
    code: spec.code,
    windowsVirtualKeyCode: spec.keyCode,
    nativeVirtualKeyCode: spec.keyCode,
    modifiers: spec.modifiers,
  };
  // 要插字符就走 keyDown（Chromium 按 text 插字），否则 rawKeyDown（只触发默认行为，不插字）。
  await pageCommand(
    'Input.dispatchKeyEvent',
    spec.text === undefined
      ? { type: 'rawKeyDown', ...base }
      : { type: 'keyDown', ...base, text: spec.text, unmodifiedText: spec.text },
  );
  await pageCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

/** 填字没成时说清楚是哪一种：不是所有失败都等于「找不到元素」。 */
export function fillFailure(status: FillStatus | string, index: number, text: string): string {
  if (status === 'not-found') return `没找到编号 ${index} 的元素（页面可能变了，先 read）。`;
  if (status === 'not-editable')
    return `编号 ${index} 的元素不能填字（不是输入框、文本域、下拉框或可编辑区域）。先 read 换一个编号。`;
  if (status === 'no-option')
    return `编号 ${index} 是下拉框，里面没有「${text}」这个选项：先 read 看可选项，或换一个值。`;
  return `值写进了编号 ${index} 的元素，但页面把它改掉了（只读、数字框或长度限制）——实际没填成功，先 read 看当前值。`;
}

/** 浏览器工具：让模型看页面并操作它。 */
export function createBrowserTool(sessionId?: string | null): ToolDefinition {
  return {
    name: 'browser_use',
    label: 'browser_use',
    description:
      '内置浏览器：打开网页、读页面、点按钮、填输入框、上传文件、按键、截图。' +
      '动作：open 打开网址（内置窗口）；external 改用本机 Chrome（专用配置目录）并操作它 —— 需要用户自己的登录态、扩展时用它；' +
      'read 读页面（正文 + 可交互元素清单，元素带编号）；' +
      'click 点某个编号（点完自动等页面安静）；type 往某个编号里写字；' +
      'upload 把本地文件交给某个编号的上传框（input type=file）；' +
      'press 按一个键（带 index 先聚焦那个元素；支持 Control+A、Shift+Tab 这类组合键）；' +
      'wait 等一段文字或一个元素出现（都不给就等页面加载完）；screenshot 截当前页；close 关掉。' +
      '先 read 拿到元素编号，再 click/type/upload —— 别猜编号。' +
      '页面内容会随请求发给模型服务商。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'open',
            'external',
            'read',
            'click',
            'type',
            'upload',
            'press',
            'wait',
            'screenshot',
            'close',
          ],
          description: '要做什么',
        },
        url: { type: 'string', description: 'open 用的网址（含 https://）' },
        index: {
          type: 'integer',
          minimum: 0,
          description: 'click / type / press / upload 用的元素编号（read 给的）',
        },
        text: { type: 'string', description: 'type 要写进去的字' },
        key: {
          type: 'string',
          description: 'press 要按的键（Enter / Tab / Escape / ArrowDown / Control+A …）',
        },
        path: {
          type: 'string',
          description: 'upload 要上传的本地文件路径（绝对路径）',
        },
        selector: {
          type: 'string',
          description: 'wait 要等出现的 CSS 选择器（与 text 二选一）',
        },
      },
      required: ['action'],
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (
      _id,
      params: {
        action: string;
        url?: string;
        index?: number;
        text?: string;
        key?: string;
        path?: string;
        selector?: string;
      },
    ) => {
      // 一动手就亮：用户看着页面就知道 Agent 正在里面操作。
      void setAgentGlow(true);
      try {
        const action = params.action;
        if (action === 'close') {
          if (external) {
            // 外部 Chrome 是用户自己的窗口：断开就好，别替他关。
            external.disconnect();
            external = null;
            return {
              content: [
                {
                  type: 'text' as const,
                  text: '已断开外部 Chrome（窗口留着，登录态也在那个专用配置里）。',
                },
              ],
              details: undefined,
            };
          }
          window?.close();
          return {
            content: [{ type: 'text' as const, text: '浏览器已关闭。' }],
            details: undefined,
          };
        }
        if (action === 'external') {
          // 要启动本机程序、并且页面内容会随请求发给模型服务商：先说清楚再动手。
          await confirmAction(sessionId, {
            kind: 'screen',
            target: '启动本机 Chrome（专用配置目录）并由 Agent 操作',
          });
          if (offlineMode())
            return {
              content: [
                {
                  type: 'text' as const,
                  text: '当前处于离线模式，Agent 不再联网操作网页。',
                },
              ],
              details: undefined,
            };
          external?.disconnect();
          external = null;
          try {
            external = await startExternalChrome();
          } catch (error) {
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `没连上外部 Chrome：${error instanceof Error ? error.message : String(error)}`,
                },
              ],
              details: undefined,
            };
          }
          const page = await readPage();
          return {
            content: [
              {
                type: 'text' as const,
                text:
                  `已接上本机 Chrome（专用配置目录）。第一次用可以在这个窗口里登录需要的网站，登录态会留在那个配置里。` +
                  `\n\n${describePage(page)}`,
              },
              ...(await screenshotContent()),
            ],
            details: undefined,
          };
        }
        if (action === 'open') {
          const url = params.url?.trim();
          if (!url)
            return {
              content: [{ type: 'text' as const, text: 'open 要给一个网址。' }],
              details: undefined,
            };
          // 离线模式：Agent 不联网。用户自己手动开网页不受影响（那是用户的行为）。
          if (offlineMode())
            return {
              content: [
                { type: 'text' as const, text: '当前处于离线模式，Agent 不再联网打开网页。' },
              ],
              details: undefined,
            };
          const target = /^https?:\/\//i.test(url) ? url : `https://${url}`;
          // 授权闸门：页面内容会随请求发给模型服务商，网址是模型挑的要问用户。
          await confirmAction(sessionId, { kind: 'screen', target: `打开网页：${target}` });
          // 接着外部 Chrome 就在那个窗口里开；否则用内置窗口。
          if (external) await external.navigate(target);
          else {
            ensureWindow();
            await view!.webContents.loadURL(target);
          }
          const page = await readPage();
          return {
            content: [
              { type: 'text' as const, text: describePage(page) },
              ...(await screenshotContent()),
            ],
            details: undefined,
          };
        }
        // 外部 Chrome 模式下不弹内置窗口：页面在用户自己的浏览器里。
        if (!external) ensureWindow();
        if (action === 'read') {
          const page = await readPage();
          return {
            content: [{ type: 'text' as const, text: describePage(page) }],
            details: undefined,
          };
        }
        if (action === 'screenshot') {
          if (!external && !view)
            return {
              content: [
                { type: 'text' as const, text: '还没有打开页面：先 open 一个网址再截图。' },
              ],
              details: undefined,
            };
          // 画面会随请求发给模型服务商：与 open / click / upload 一致，先问用户。
          await confirmAction(sessionId, { kind: 'screen', target: '浏览器页面截图' });
          return { content: await screenshotContent(), details: undefined };
        }
        if (action === 'click') {
          if (params.index === undefined)
            return {
              content: [{ type: 'text' as const, text: 'click 要给元素编号（先 read）。' }],
              details: undefined,
            };
          const result = await evaluateInPage<string>(clickScript(params.index));
          if (result !== 'clicked')
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `没找到编号 ${params.index} 的元素（页面可能变了，先 read）。`,
                },
              ],
              details: undefined,
            };
          const settled = await waitForSettle();
          const page = await readPage();
          return {
            content: [
              {
                type: 'text' as const,
                text:
                  describePage(page) +
                  (settled === 'timeout'
                    ? `\n\n（点击后 ${SETTLE_TIMEOUT_MS / 1000} 秒内页面没有安静下来：内容可能还在加载，下一步可以先 wait 等具体文字或元素。）`
                    : ''),
              },
            ],
            details: undefined,
          };
        }
        if (action === 'type') {
          if (params.index === undefined || params.text === undefined)
            return {
              content: [{ type: 'text' as const, text: 'type 要给元素编号与要写的字。' }],
              details: undefined,
            };
          const result = await evaluateInPage<string>(fillScript(params.index, params.text));
          if (result !== 'filled')
            return {
              content: [
                { type: 'text' as const, text: fillFailure(result, params.index, params.text) },
              ],
              details: undefined,
            };
          return {
            content: [
              {
                type: 'text' as const,
                text: `已把「${params.text}」填进编号 ${params.index} 的元素。`,
              },
            ],
            details: undefined,
          };
        }
        if (action === 'upload') {
          const file = params.path?.trim();
          if (params.index === undefined || !file)
            return {
              content: [{ type: 'text' as const, text: 'upload 要给元素编号与本地文件路径。' }],
              details: undefined,
            };
          const absolute = resolve(file);
          try {
            if (!statSync(absolute).isFile())
              return {
                content: [{ type: 'text' as const, text: `不是文件：${absolute}` }],
                details: undefined,
              };
          } catch {
            return {
              content: [{ type: 'text' as const, text: `找不到这个文件：${absolute}` }],
              details: undefined,
            };
          }
          // 文件内容会离开本机到网站那边：先问用户，卡片上写清哪个文件发到哪里。
          await confirmAction(sessionId, {
            kind: 'upload',
            target: `${absolute} → ${external ? await external.url() : view!.webContents.getURL()}`,
          });
          let evaluation: Record<string, unknown>;
          try {
            evaluation = await pageCommand('Runtime.evaluate', {
              expression: uploadTargetScript(params.index),
              returnByValue: false,
            });
          } catch (error) {
            return {
              content: [
                {
                  type: 'text' as const,
                  text:
                    `打不开页面的调试通道：${error instanceof Error ? error.message : String(error)}。` +
                    '内置浏览器被别的调试器占着时会这样；接的是外部 Chrome 就确认窗口还开着。',
                },
              ],
              details: undefined,
            };
          }
          const result = evaluation.result as { objectId?: string; value?: unknown } | undefined;
          const objectId = result?.objectId;
          if (!objectId)
            return {
              content: [
                {
                  type: 'text' as const,
                  text:
                    result?.value === 'not-found'
                      ? `没找到编号 ${params.index} 的元素（页面可能变了，先 read）。`
                      : `编号 ${params.index} 不是上传框：文件只能挂到 input type=file 上，先 read 找 file 类型的元素。`,
                },
              ],
              details: undefined,
            };
          let attached = true;
          try {
            await pageCommand('DOM.setFileInputFiles', { files: [absolute], objectId });
            // 读回：文件真在框里才算传上（页面可能立刻清空，或这个框已经被框架换掉）。
            const check = await pageCommand('Runtime.callFunctionOn', {
              objectId,
              functionDeclaration: 'function () { return this.files ? this.files.length : -1; }',
              returnByValue: true,
            });
            const inner = check.result as { value?: unknown } | undefined;
            attached = Number(inner?.value) > 0;
          } catch (error) {
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `文件没挂上：${error instanceof Error ? error.message : String(error)}。先 read 再试一次。`,
                },
              ],
              details: undefined,
            };
          }
          if (!attached)
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `编号 ${params.index} 的上传框没接住 ${basename(absolute)}（页面可能只收特定格式，或者它已经把文件清掉了）。`,
                },
              ],
              details: undefined,
            };
          const settled = await waitForSettle();
          const page = await readPage();
          return {
            content: [
              {
                type: 'text' as const,
                text:
                  `已把 ${basename(absolute)} 挂到编号 ${params.index} 的上传框。多数网站还要再点一次提交。` +
                  `\n\n${describePage(page)}` +
                  (settled === 'timeout'
                    ? `\n\n（上传后 ${SETTLE_TIMEOUT_MS / 1000} 秒内页面没有安静下来：它可能还在读文件，下一步可以先 wait 等具体文字或元素。）`
                    : ''),
              },
            ],
            details: undefined,
          };
        }
        if (action === 'press') {
          const key = params.key?.trim();
          if (!key)
            return {
              content: [{ type: 'text' as const, text: 'press 要给一个键名。' }],
              details: undefined,
            };
          const spec = keySpec(key);
          if (!spec)
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `认不出「${key}」这个键名：用 Enter / Tab / Escape / ArrowDown / Space，或 Control+A 这类组合键；单个字符也行（要打「+」本身请用 type）。`,
                },
              ],
              details: undefined,
            };
          // 按键发给了谁必须先确认：没有焦点时回车落在页面主体上，等于乱发。
          if (params.index !== undefined) {
            const focused = await evaluateInPage<string>(focusScript(params.index));
            if (focused !== 'focused')
              return {
                content: [
                  {
                    type: 'text' as const,
                    text:
                      focused === 'not-found'
                        ? `没找到编号 ${params.index} 的元素（页面可能变了，先 read）。`
                        : `编号 ${params.index} 的元素无法聚焦，按键没法发给它。先 read 换一个编号。`,
                  },
                ],
                details: undefined,
              };
          } else {
            const target = await evaluateInPage<string>(activeTargetScript());
            if (target === 'none')
              return {
                content: [
                  {
                    type: 'text' as const,
                    text: '页面上没有聚焦的输入框：这时按键会发到页面主体上，多半不生效。先 click 点中输入框、用 type 填字，或给 press 传 index。',
                  },
                ],
                details: undefined,
              };
          }
          try {
            await pressKey(spec);
          } catch (error) {
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `按键没发出去：${error instanceof Error ? error.message : String(error)}。`,
                },
              ],
              details: undefined,
            };
          }
          const settled = await waitForSettle();
          const page = await readPage();
          return {
            content: [
              {
                type: 'text' as const,
                text:
                  describePage(page) +
                  (settled === 'timeout'
                    ? `\n\n（按键后 ${SETTLE_TIMEOUT_MS / 1000} 秒内页面没有安静下来：内容可能还在加载，下一步可以先 wait 等具体文字或元素。）`
                    : ''),
              },
            ],
            details: undefined,
          };
        }
        if (action === 'wait') {
          const text = params.text?.trim();
          const selector = params.selector?.trim();
          const condition = text
            ? { kind: 'text' as const, value: text }
            : selector
              ? { kind: 'selector' as const, value: selector }
              : { kind: 'load' as const };
          const label = text ? `文字「${text}」` : selector ? `元素 ${selector}` : '页面加载';
          let result: string;
          try {
            result = await evaluateInPage<string>(waitScript(condition, WAIT_TIMEOUT_MS));
          } catch (error) {
            // 选择器写错、或等的中途页面导航了：如实说是哪一种，别让模型以为等到了。
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `等待${label}时出错：${error instanceof Error ? error.message : String(error)}。选择器要写合法 CSS，页面导航会打断等待。`,
                },
              ],
              details: undefined,
            };
          }
          const page = await readPage();
          return {
            content: [
              {
                type: 'text' as const,
                text:
                  (result === 'met'
                    ? `${label}已出现。`
                    : `${label}在 ${WAIT_TIMEOUT_MS / 1000} 秒内没有出现：可能还要等，或条件写错了。`) +
                  `\n\n${describePage(page)}`,
              },
            ],
            details: undefined,
          };
        }
        return {
          content: [{ type: 'text' as const, text: `不认识的动作：${action}` }],
          details: undefined,
        };
      } catch (error) {
        return {
          content: [
            { type: 'text' as const, text: error instanceof Error ? error.message : String(error) },
          ],
          details: undefined,
        };
      }
    },
  };
}
