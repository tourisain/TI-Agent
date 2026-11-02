/**
 * 截图：给模型一双眼睛。
 *
 * 可访问性控件树给不出东西的时候（画布、自绘控件、渲染差异大），「看一眼屏幕」
 * 比猜靠谱 —— 前提是模型支持视觉。截出来的 PNG 存到工作目录，模型用 read 工具
 * 就能看到。
 *
 * 局部截图（region）是抗噪的关键：UI grounding 的做法是「先大致定位，再放大那块
 * 复核」，直接看整屏的小字既看不清也容易认错。
 *
 * 只读：截图不抢焦点、不发送任何内容；文件落在会话的工作目录里。
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { confirmAction } from './approval';

export interface CaptureRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 区域参数必须是有限正数：坐标会被拼进命令，脏数据不能进去。 */
export function validRegion(region: unknown): region is CaptureRegion {
  if (!region || typeof region !== 'object') return false;
  const value = region as Record<string, unknown>;
  return (
    ['x', 'y', 'width', 'height'].every((key) => {
      const item = value[key];
      return typeof item === 'number' && Number.isFinite(item) && item >= 0;
    }) &&
    (value.width as number) > 0 &&
    (value.height as number) > 0
  );
}

/** Windows 截图脚本：GDI+ 抓屏并存 PNG。坐标与路径都是校验过的数字/系统路径。 */
function windowsScript(output: string, region?: CaptureRegion): string {
  const bounds = region
    ? `$b = New-Object System.Drawing.Rectangle(${Math.round(region.x)}, ${Math.round(region.y)}, ${Math.round(region.width)}, ${Math.round(region.height)})`
    : `$b = [System.Windows.Forms.SystemInformation]::VirtualScreen`;
  return [
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    bounds,
    '$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height',
    '$g = [System.Drawing.Graphics]::FromImage($bmp)',
    '$g.CopyFromScreen($b.X, $b.Y, 0, 0, $bmp.Size)',
    '$bmp.Save(' + JSON.stringify(output) + ', [System.Drawing.Imaging.ImageFormat]::Png)',
    '$g.Dispose()',
    '$bmp.Dispose()',
  ].join('; ');
}

/** macOS 截图：screencapture（-x 不响铃，-R 截指定区域）。 */
function macosArgs(output: string, region?: CaptureRegion): string[] {
  if (!region) return ['-x', output];
  return [
    '-x',
    '-R' +
      `${Math.round(region.x)},${Math.round(region.y)},${Math.round(region.width)},${Math.round(region.height)}`,
    output,
  ];
}

/** 截屏并返回文件路径（失败时抛错，错误信息说清原因）。 */
export async function captureScreen(outputDir: string, region?: CaptureRegion): Promise<string> {
  const file = join(outputDir, `screen-${Date.now()}.png`);
  const platform = process.platform;
  if (platform === 'win32') {
    await new Promise<void>((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', windowsScript(file, region)],
        { timeout: 20_000, windowsHide: true },
        (error) => (error ? reject(new Error(`截图失败：${error.message}`)) : resolve()),
      );
    });
  } else if (platform === 'darwin') {
    await new Promise<void>((resolve, reject) => {
      execFile('screencapture', macosArgs(file, region), { timeout: 20_000 }, (error) =>
        error ? reject(new Error(`截图失败：${error.message}`)) : resolve(),
      );
    });
  } else {
    throw new Error('这个平台还没有截图实现（Linux 需要另外接 X11/Wayland 的截图工具）。');
  }
  if (!existsSync(file)) throw new Error('截图命令跑完了，但没拿到图片。');
  return file;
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
      const dir = mkdtempSync(join(tmpdir(), 'ti-agent-screen-'));
      try {
        // 授权闸门：画面会随请求发给模型服务商，屏幕上有什么用户得能决定。
        await confirmAction(sessionId, {
          kind: 'screen',
          target: region
            ? `局部区域（${Math.round(region.x)}, ${Math.round(region.y)} 起 ${Math.round(region.width)}×${Math.round(region.height)}）`
            : '整屏',
        });
        const file = await captureScreen(dir, region as CaptureRegion | undefined);
        // 画面直接进工具结果（内核的工具结果支持图片块）：模型这一轮就看见了，
        // 不用再 read 一次，也就不必把图片落在用户的工作目录里。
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
        // 临时目录用完即删：截图留在 %TEMP% 里就是一份谁都能翻的屏幕快照。
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}
