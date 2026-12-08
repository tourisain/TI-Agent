/**
 * 截图：给模型一双眼睛；也是人工框选截图的抓屏引擎。
 *
 * 可访问性控件树给不出东西的时候（画布、自绘控件、渲染差异大），「看一眼屏幕」
 * 比猜靠谱 —— 前提是模型支持视觉。
 *
 * **为什么用 GDI+ 而不是 Electron 的 desktopCapturer**：同一台机器、同一块屏实测，
 * desktopCapturer 抓一次要 1.5–2.0 秒（半尺寸也还是 1.3–1.5 秒），
 * GDI+ 连 PowerShell 启动一起算只要 0.6 秒。截图是「点了就要看见」的操作，
 * 这一秒是用户直接感知到的。代价是要起一个子进程：所以 -ExecutionPolicy Bypass
 * 与一次重试都写上，不让「脚本被策略拦下」变成一次失败。
 *
 * 只读：截图不抢焦点、不发送任何内容。
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { screen as electronScreen } from 'electron';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { validRegion, type ScreenRegion } from '../../shared/screen-watch';
import { confirmAction } from './approval';

/** 屏幕坐标下的一块矩形（DIP，与 screen_elements 的坐标同一套）。 */
export interface GrabRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 抓不到就重试一次：切换分辨率、刚解锁、显示器刚插上时首帧可能是黑的。 */
const ATTEMPTS = 2;

function int(value: number): number {
  return Math.round(Number.isFinite(value) ? value : 0);
}

/** 所有显示器合起来的范围（虚拟屏幕）：「整屏」与旧的 VirtualScreen 语义一致。 */
export function virtualBounds(): GrabRect {
  const displays = electronScreen.getAllDisplays();
  if (!displays.length) return { x: 0, y: 0, width: 1, height: 1 };
  const left = Math.min(...displays.map((item) => item.bounds.x));
  const top = Math.min(...displays.map((item) => item.bounds.y));
  const right = Math.max(...displays.map((item) => item.bounds.x + item.bounds.width));
  const bottom = Math.max(...displays.map((item) => item.bounds.y + item.bounds.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * GDI+ 抓屏脚本。坐标与尺寸都是取整后的数字、路径走 JSON.stringify —— 没有可注入的字符串。
 *
 * 不加载 System.Windows.Forms：矩形由调用方从 Electron 的显示器信息算好传进来，
 * 少一次 Add-Type 就少一份在受限环境里失败的可能。
 */
export function grabScript(file: string, rect: GrabRect, format: 'png' | 'jpeg'): string {
  const imageFormat = format === 'png' ? 'Png' : 'Jpeg';
  return [
    'Add-Type -AssemblyName System.Drawing',
    `$b = New-Object System.Drawing.Rectangle(${int(rect.x)}, ${int(rect.y)}, ${Math.max(1, int(rect.width))}, ${Math.max(1, int(rect.height))})`,
    '$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height',
    '$g = [System.Drawing.Graphics]::FromImage($bmp)',
    '$g.CopyFromScreen($b.X, $b.Y, 0, 0, $bmp.Size)',
    `$bmp.Save(${JSON.stringify(file)}, [System.Drawing.Imaging.ImageFormat]::${imageFormat})`,
    '$g.Dispose()',
    '$bmp.Dispose()',
  ].join('; ');
}

function runPowerShell(script: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: 20_000, windowsHide: true },
      (error) => (error ? reject(new Error(`截图失败：${error.message}`)) : resolve()),
    );
  });
}

/**
 * 抓一块屏幕区域并存成文件；失败抛错，错误信息说清原因。调用方负责删文件。
 *
 * 失败会再试一次：这类失败大多是瞬时的（锁屏切换、分辨率变化），
 * 自动重试比让用户再点一次截图便宜。
 */
export async function grabScreenToFile(
  file: string,
  rect: GrabRect,
  format: 'png' | 'jpeg',
): Promise<void> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    try {
      await runPowerShell(grabScript(file, rect, format));
      if (!existsSync(file)) throw new Error('截图命令跑完了，但没拿到图片。');
      return;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }
  throw lastError ?? new Error('截图失败。');
}

/** 截图工具：给模型一双眼睛。 */
export function createScreenCaptureTool(sessionId?: string | null): ToolDefinition {
  return {
    name: 'screen_capture',
    label: 'screen_capture',
    description:
      '截屏并把画面直接返回给你（不落盘、不抢焦点）。' +
      '控件树给不出元素时（画布、自绘控件）先看屏幕；' +
      '认不准时用 region 只截那一小块放大复核，别在整屏小字里猜坐标。' +
      '只有支持视觉的模型看得到画面；不支持就改用控件树。',
    parameters: {
      type: 'object',
      properties: {
        region: {
          type: 'object',
          description: '只截这一块（放大复核用）；不填就截整屏',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number' },
            height: { type: 'number' },
          },
          required: ['x', 'y', 'width', 'height'],
          additionalProperties: false,
        },
      },
      required: [],
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: { region?: unknown }) => {
      const region = params.region === undefined ? undefined : params.region;
      if (region !== undefined && !validRegion(region))
        return {
          content: [
            {
              type: 'text' as const,
              text: 'region 的 x/y/width/height 得是 0 以上的数字（width、height 大于 0）。',
            },
          ],
          details: undefined,
        };
      // 临时目录用完即删：截图留在 %TEMP% 里就是一份谁都能翻的屏幕快照。
      const dir = mkdtempSync(join(tmpdir(), 'ti-agent-screen-'));
      try {
        // 授权闸门：画面会随请求发给模型服务商，屏幕上有什么用户得能决定。
        await confirmAction(sessionId, {
          kind: 'screen',
          target: region
            ? `局部区域（${Math.round(region.x)}, ${Math.round(region.y)} 起 ${Math.round(region.width)}×${Math.round(region.height)}）`
            : '整屏',
        });
        const rect = region ? (region as ScreenRegion) : virtualBounds();
        const file = join(dir, 'shot.png');
        await grabScreenToFile(file, rect, 'png');
        // 画面直接进工具结果（内核的工具结果支持图片块）：模型这一轮就看见了。
        const data = readFileSync(file).toString('base64');
        return {
          content: [
            { type: 'text' as const, text: `屏幕已截取${region ? '（局部）' : '（整屏）'}。` },
            { type: 'image' as const, data, mimeType: 'image/png' },
          ],
          details: undefined,
        };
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
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}
