/**
 * 外部 Chrome：用专用配置目录启动本机 Chrome，再用 CDP 驱动它。
 *
 * 为什么不做 Chrome 扩展：Chrome 不允许程序静默装扩展（用户得手动进 chrome://extensions），
 * 扩展的站点权限又是另一整套要维护的东西。Chrome 136 起还拒绝在默认配置上开调试端口，
 * 所以这里用一个独立配置目录：在那个窗口里登录一次，登录态就留在 userData/chrome-profile。
 *
 * 驱动层只用 Node 自带的 WebSocket（undici）：不引 ws，也不引 playwright / puppeteer。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';

/** 等端口文件的上限：Chrome 冷启动要几秒，别让工具调用立刻判死。 */
const PORT_WAIT_MS = 15_000;
/** 导航后等文档加载完的上限。 */
const LOAD_WAIT_MS = 10_000;
/** 轮询间隔。 */
const POLL_MS = 150;

/** Node 22+ 自带 WebSocket；这里只声明用到的方法，不引额外类型。 */
interface Socket {
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  send(data: string): void;
  close(): void;
}

const SocketImpl = (globalThis as unknown as { WebSocket?: new (url: string) => Socket }).WebSocket;

/** 本机可能的 Chrome 位置：装在哪种目录下都能找到。 */
export function chromeCandidates(): string[] {
  const programFiles = process.env.ProgramFiles ?? '';
  const programFilesX86 = process.env['ProgramFiles(x86)'] ?? '';
  const localAppData = process.env.LOCALAPPDATA ?? '';
  return [
    process.env.TI_AGENT_CHROME ?? '',
    programFiles ? join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    programFilesX86 ? join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    localAppData ? join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter((path) => path.length > 0);
}

/** 装上就能用；找不到时给一句能照做的话。 */
export function findChrome(): string {
  const found = chromeCandidates().find((path) => existsSync(path));
  if (found) return found;
  throw new Error(
    '没找到本机 Chrome：装一个 Google Chrome，或把环境变量 TI_AGENT_CHROME 指向 chrome.exe 的完整路径。',
  );
}

/** 专用配置目录：登录态与扩展都留在这里，不动用户平时的 Chrome。 */
export function chromeProfileDir(): string {
  return join(app.getPath('userData'), 'chrome-profile');
}

/** 启动参数：端口给 0 让 Chrome 自己挑空闲端口，避免与别的调试端口打架。 */
export function chromeArgs(profile: string): string[] {
  return [
    '--user-data-dir=' + profile,
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ];
}

/** DevToolsActivePort 的第一行是端口；文件还没写完或内容不对时返回 null。 */
export function parsePortFile(text: string): number | null {
  const port = Number(text.split(/\r?\n/)[0]?.trim());
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : null;
}

export interface ExternalChrome {
  port: number;
  /** 在页面里跑一段脚本，按值返回（与 webContents.executeJavaScript 的用法一致）。 */
  evaluate<T>(script: string): Promise<T>;
  /** 同上但要元素句柄：上传要拿 objectId 交给 DOM.setFileInputFiles。 */
  evaluateHandle(script: string): Promise<{ objectId?: string; value?: unknown }>;
  /** 原样发一条 CDP 命令，返回结果对象（与 Electron 的 debugger.sendCommand 同形）。 */
  command(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  navigate(url: string): Promise<void>;
  screenshot(): Promise<{ data: string; mimeType: string }>;
  url(): Promise<string>;
  disconnect(): void;
}

interface Target {
  type?: string;
  webSocketDebuggerUrl?: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 调试端口活着才算数：上一轮留下的文件可能指着一个已经退出的 Chrome。 */
async function portAlive(port: number): Promise<boolean> {
  try {
    const response = await fetch('http://127.0.0.1:' + port + '/json/version');
    return response.ok;
  } catch {
    return false;
  }
}

async function readPort(portFile: string): Promise<number | null> {
  try {
    const port = parsePortFile(await readFile(portFile, 'utf8'));
    return port && (await portAlive(port)) ? port : null;
  } catch {
    return null;
  }
}

async function waitForPort(portFile: string): Promise<number> {
  const deadline = Date.now() + PORT_WAIT_MS;
  while (Date.now() < deadline) {
    const port = await readPort(portFile);
    if (port) return port;
    await sleep(POLL_MS);
  }
  throw new Error(
    'Chrome 没给出调试端口：多半是同一个配置目录已经被另一个 Chrome 占着，先关掉那个窗口再试。',
  );
}

async function waitForPage(port: number): Promise<Target> {
  const deadline = Date.now() + PORT_WAIT_MS;
  while (Date.now() < deadline) {
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/json/list');
      const targets = (await response.json()) as Target[];
      const page = targets.find((item) => item.type === 'page' && item.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      // 端口刚开，列表还取不到：继续等。
    }
    await sleep(POLL_MS);
  }
  throw new Error('Chrome 开着，但里面没有可操作的页面标签。');
}

/** 连上某个标签页：一条 WebSocket 对应一个页面，命令不用再带 sessionId。 */
function connect(wsUrl: string, port: number): Promise<ExternalChrome> {
  if (!SocketImpl)
    return Promise.reject(new Error('当前运行时不支持 WebSocket，无法连接外部 Chrome。'));
  return new Promise((resolve, reject) => {
    const socket = new SocketImpl(wsUrl);
    const pending = new Map<
      number,
      { resolve: (value: unknown) => void; reject: (error: Error) => void }
    >();
    let nextId = 1;
    let opened = false;
    const fail = (message: string) => {
      for (const waiter of pending.values()) waiter.reject(new Error(message));
      pending.clear();
    };
    socket.addEventListener('message', (event) => {
      let message: { id?: number; result?: Record<string, unknown>; error?: { message?: string } };
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.id === undefined) return;
      const waiter = pending.get(message.id);
      if (!waiter) return;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message ?? 'CDP 调用失败'));
      else waiter.resolve(message.result ?? {});
    });
    socket.addEventListener('error', () => {
      fail('Chrome 的调试通道出错（窗口关掉了？）');
      if (!opened) reject(new Error('连不上 Chrome 的调试通道。'));
    });
    socket.addEventListener('open', () => {
      opened = true;
      const command = (method: string, params?: Record<string, unknown>) =>
        new Promise<Record<string, unknown>>((done, failed) => {
          const id = nextId++;
          pending.set(id, {
            resolve: (value) => done(value as Record<string, unknown>),
            reject: failed,
          });
          socket.send(JSON.stringify({ id, method, params: params ?? {} }));
        });
      const evaluateRaw = async (script: string, byValue: boolean) => {
        const result = await command('Runtime.evaluate', {
          expression: script,
          returnByValue: byValue,
          awaitPromise: true,
          userGesture: true,
        });
        const body = result as {
          result?: { value?: unknown; objectId?: string };
          exceptionDetails?: { text?: string };
        };
        if (body.exceptionDetails) throw new Error(body.exceptionDetails.text ?? '页面脚本出错');
        return body.result ?? {};
      };
      resolve({
        port,
        command,
        async evaluate<T>(script: string) {
          return (await evaluateRaw(script, true)).value as T;
        },
        async evaluateHandle(script: string) {
          return evaluateRaw(script, false);
        },
        async navigate(url: string) {
          await command('Page.navigate', { url });
          // 导航后脚本上下文会换掉：轮询 readyState，换到新文档之后才算到。
          const deadline = Date.now() + LOAD_WAIT_MS;
          while (Date.now() < deadline) {
            try {
              const state = await evaluateRaw('document.readyState', true);
              if (state.value === 'complete') return;
            } catch {
              // 还在导航中：继续等。
            }
            await sleep(POLL_MS);
          }
        },
        async screenshot() {
          const shot = await command('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
          const data = (shot as { data?: string }).data;
          if (!data) throw new Error('截图失败：Chrome 没返回画面。');
          return { data, mimeType: 'image/jpeg' };
        },
        async url() {
          try {
            return (await evaluateRaw('location.href', true)).value as string;
          } catch {
            return '';
          }
        },
        disconnect() {
          socket.close();
        },
      });
    });
  });
}

/** 启动（或接上已经在跑的）外部 Chrome，返回可操作的页面。 */
export async function startExternalChrome(): Promise<ExternalChrome> {
  const chrome = findChrome();
  const profile = chromeProfileDir();
  mkdirSync(profile, { recursive: true });
  const portFile = join(profile, 'DevToolsActivePort');
  // 已经在跑就直接接上：用户切走再回来不该重开一个窗口。
  const alive = await readPort(portFile);
  if (alive) return connect((await waitForPage(alive)).webSocketDebuggerUrl!, alive);
  rmSync(portFile, { force: true });
  spawn(chrome, chromeArgs(profile), { detached: true, stdio: 'ignore' }).unref();
  const port = await waitForPort(portFile);
  return connect((await waitForPage(port)).webSocketDebuggerUrl!, port);
}
