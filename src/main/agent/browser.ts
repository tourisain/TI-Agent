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
import { join } from 'node:path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { confirmAction } from './approval';
import { offlineMode } from './offline';
import { onTaskStatus } from './task-status';
import { savedIcon } from '../settings/prefs';
import {
  EXTRACT_SCRIPT,
  activeTargetScript,
  clickScript,
  fillScript,
  focusScript,
  settleScript,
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
    window = null;
    view = null;
  });
  void window.loadFile(join(__dirname, '../renderer/browser.html'));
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

async function readPage(): Promise<BrowserPage> {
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
async function waitForSettle(
  contents: Electron.WebContents,
  timeoutMs = SETTLE_TIMEOUT_MS,
): Promise<'settled' | 'timeout'> {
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

/** 按键名 → Electron 的输入事件。 */
function sendKey(contents: Electron.WebContents, key: string): void {
  const special = new Set([
    'Enter',
    'Tab',
    'Escape',
    'Backspace',
    'Delete',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'Space',
  ]);
  if (special.has(key)) {
    contents.sendInputEvent({ type: 'keyDown', keyCode: key });
    contents.sendInputEvent({ type: 'keyUp', keyCode: key });
    return;
  }
  // 普通字符：逐字敲进去。
  for (const character of key) {
    contents.sendInputEvent({ type: 'char', keyCode: character });
  }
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
      '内置浏览器：打开网页、读页面、点按钮、填输入框、按键、截图。' +
      '动作：open 打开网址；read 读页面（正文 + 可交互元素清单，元素带编号）；' +
      'click 点某个编号（点完自动等页面安静）；type 往某个编号里写字；press 按一个键（带 index 先聚焦那个元素）；' +
      'wait 等一段文字或一个元素出现（都不给就等页面加载完）；screenshot 截当前页；close 关掉。' +
      '先 read 拿到元素编号，再 click/type —— 别猜编号。' +
      '页面内容会随请求发给模型服务商。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['open', 'read', 'click', 'type', 'press', 'wait', 'screenshot', 'close'],
          description: '要做什么',
        },
        url: { type: 'string', description: 'open 用的网址（含 https://）' },
        index: {
          type: 'integer',
          minimum: 0,
          description: 'click / type / press 用的元素编号（read 给的）',
        },
        text: { type: 'string', description: 'type 要写进去的字' },
        key: {
          type: 'string',
          description: 'press 要按的键（Enter / Tab / Escape / ArrowDown …）',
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
        selector?: string;
      },
    ) => {
      // 一动手就亮：用户看着页面就知道 Agent 正在里面操作。
      void setAgentGlow(true);
      try {
        const action = params.action;
        if (action === 'close') {
          window?.close();
          return {
            content: [{ type: 'text' as const, text: '浏览器已关闭。' }],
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
          ensureWindow();
          await view!.webContents.loadURL(target);
          const page = await readPage();
          return {
            content: [
              { type: 'text' as const, text: describePage(page) },
              ...(await screenshotContent()),
            ],
            details: undefined,
          };
        }
        ensureWindow();
        if (action === 'read') {
          const page = await readPage();
          return {
            content: [{ type: 'text' as const, text: describePage(page) }],
            details: undefined,
          };
        }
        if (action === 'screenshot') {
          return { content: await screenshotContent(), details: undefined };
        }
        if (action === 'click') {
          if (params.index === undefined)
            return {
              content: [{ type: 'text' as const, text: 'click 要给元素编号（先 read）。' }],
              details: undefined,
            };
          const result = await view!.webContents.executeJavaScript(clickScript(params.index));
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
          const settled = await waitForSettle(view!.webContents);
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
          const result = (await view!.webContents.executeJavaScript(
            fillScript(params.index, params.text),
          )) as string;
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
        if (action === 'press') {
          const key = params.key?.trim();
          if (!key)
            return {
              content: [{ type: 'text' as const, text: 'press 要给一个键名。' }],
              details: undefined,
            };
          // 按键发给了谁必须先确认：没有焦点时回车落在页面主体上，等于乱发。
          if (params.index !== undefined) {
            const focused = (await view!.webContents.executeJavaScript(
              focusScript(params.index),
            )) as string;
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
            const target = await view!.webContents.executeJavaScript(activeTargetScript());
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
          sendKey(view!.webContents, key);
          const settled = await waitForSettle(view!.webContents);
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
            result = (await view!.webContents.executeJavaScript(
              waitScript(condition, WAIT_TIMEOUT_MS),
            )) as string;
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
