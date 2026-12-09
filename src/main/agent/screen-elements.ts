/**
 * 界面元素列举：把前台窗口的 UI Automation 元素列出来（名称、控件类型、屏幕坐标）。
 *
 * 为什么：截图只有像素，模型在里面找「那个按钮」靠猜；元素树给出名字与位置，
 * 模型能先定位再让 cua-driver 去点（点仍由 cua-driver 执行 —— 我们不注入鼠标）。
 *
 * 怎么实现：Windows 自带的 UI Automation（UIAutomationClient）能读别的程序的控件树，
 * 但 Node 里没有现成的绑定 —— 借系统自带的 PowerShell 调 UIA，脚本写在用户数据目录里。
 * 不引新依赖是这个前提下的最小做法。
 *
 * 读的是「本机界面结构」，不联网、不写别处 —— 与截图同一性质（都是本机可观测面）。
 */
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { confirmAction } from './approval';

/** 列举超时：UIA 偶尔会被卡住的控件拖慢，超时就如实说超时。 */
const TIMEOUT_MS = 20_000;
/** 最多列多少个元素：模型看几十个就够，再多只是占上下文。 */
const MAX_ELEMENTS = 60;

/**
 * 列举脚本（纯 ASCII：PowerShell 5.1 按 ANSI 读 .ps1，中文会被读坏）。
 */
const LIST_SCRIPT = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class TiFocus {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
}
"@
$hwnd = [TiFocus]::GetForegroundWindow()
if ($hwnd -eq [IntPtr]::Zero) {
  Write-Output '{"ok":false,"error":"no-foreground-window"}'
  exit 0
}
$sb = New-Object System.Text.StringBuilder 1024
[void][TiFocus]::GetWindowText($hwnd, $sb, 1024)
$title = $sb.ToString()
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($root -eq $null) {
  Write-Output ('{"ok":false,"error":"no-uia-tree","window":' + ($title | ConvertTo-Json -Compress) + '}')
  exit 0
}
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$items = New-Object System.Collections.ArrayList
function Walk($element, $depth) {
  if ($depth -gt 4 -or $items.Count -ge 300) { return }
  $child = $walker.GetFirstChild($element)
  while ($child -ne $null) {
    try {
      $name = $child.Current.Name
      $id = $child.Current.AutomationId
      if ($name -or $id) {
        $rect = $child.Current.BoundingRectangle
        [void]$items.Add([pscustomobject]@{
          name = $name
          type = ($child.Current.ControlType.ProgrammaticName -replace '^ControlType\\.', '')
          id = $id
          x = [int]$rect.X
          y = [int]$rect.Y
          w = [int]$rect.Width
          h = [int]$rect.Height
        })
      }
    } catch {}
    Walk $child ($depth + 1)
    $child = $walker.GetNextSibling($child)
  }
}
Walk $root 0
$payload = [pscustomobject]@{ ok = $true; window = $title; elements = $items }
Write-Output ($payload | ConvertTo-Json -Depth 4 -Compress)
`;

/** 脚本元素（字段与 PowerShell 输出一致）。 */
export interface WindowElement {
  name?: string;
  type?: string;
  id?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface ElementListing {
  ok: boolean;
  window?: string;
  error?: string;
  elements?: WindowElement[];
}

/**
 * 把元素列表排成模型看得懂的几行。
 *
 * 纯函数：脚本跑出来的 JSON 交给它格式化，测试不用起进程。
 */
export function formatElements(listing: ElementListing, limit = MAX_ELEMENTS): string {
  if (!listing.ok) {
    const reason =
      listing.error === 'no-foreground-window'
        ? '当前没有前台窗口（窗口最小化了或焦点在别处）。'
        : listing.error === 'no-uia-tree'
          ? '这个窗口没有可读的元素树（自绘界面、或者它不支持 UI Automation）。'
          : `读界面元素失败：${listing.error ?? '原因不明'}`;
    return reason;
  }
  const elements = listing.elements ?? [];
  if (!elements.length) return `窗口「${listing.window ?? ''}」里没有读到带名字或标识的元素。`;
  const lines = elements.slice(0, limit).map((element, index) => {
    const label = element.name || element.id || '(无名字)';
    const type = element.type ?? 'Element';
    const box = `(${element.x ?? 0},${element.y ?? 0}) ${element.w ?? 0}x${element.h ?? 0}`;
    return `${index + 1}. [${type}] ${label} ${box}`;
  });
  const more = elements.length > limit ? `\n（还有 ${elements.length - limit} 个没列）` : '';
  return `窗口「${listing.window ?? ''}」的元素：\n${lines.join('\n')}${more}`;
}

/** 跑脚本读前台窗口的元素。 */
async function readWindowElements(): Promise<ElementListing> {
  // 固定文件名、每次覆盖：每次调用都建临时目录的话，反复调用会在 %TEMP% 攒一堆垃圾。
  const script = join(tmpdir(), 'ti-agent-list-elements.ps1');
  writeFileSync(script, LIST_SCRIPT, 'utf8');
  const output = await new Promise<string>((resolve, reject) => {
    execFile(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) reject(new Error(stderr.trim() || error.message));
        else resolve(stdout);
      },
    );
  });
  const line = output
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
    .at(-1);
  if (!line) throw new Error('脚本没有输出');
  return JSON.parse(line) as ElementListing;
}

/** 界面元素工具：模型用它定位可点的控件。 */
export function createScreenElementsTool(sessionId?: string | null): ToolDefinition {
  return {
    name: 'screen_elements',
    label: 'screen_elements',
    description:
      '列出当前前台窗口的界面元素（名称、控件类型、屏幕坐标）：截图看不清、或要找某个按钮时先用它定位。' +
      '它只读界面结构、不点不输入 —— 点击交给 cua-driver。',
    parameters: {
      type: 'object',
      properties: {
        filter: {
          type: 'string',
          maxLength: 100,
          description: '只留名字或类型里含这个词的元素（不给就是全列）',
        },
        limit: { type: 'number', minimum: 1, maximum: 60, description: '最多列几个（默认 60）' },
      },
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: { filter?: string; limit?: number }) => {
      try {
        // 控件名里就是窗口标题与按钮文字（密码管理器、银行、私信都在里面）：
        // 与 screen_capture / screen_watch 同一类，也得先问。
        await confirmAction(sessionId, {
          kind: 'screen',
          target: '读取前台窗口的界面元素（标题与控件名）',
        });
        const listing = await readWindowElements();
        const filter = (params.filter ?? '').trim().toLowerCase();
        const elements = filter
          ? (listing.elements ?? []).filter((element) =>
              `${element.name ?? ''} ${element.type ?? ''} ${element.id ?? ''}`
                .toLowerCase()
                .includes(filter),
            )
          : listing.elements;
        return {
          content: [
            {
              type: 'text' as const,
              text: formatElements({ ...listing, elements }, params.limit ?? MAX_ELEMENTS),
            },
          ],
          details: undefined,
        };
      } catch (error) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `读界面元素失败：${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          details: undefined,
          isError: true,
        };
      }
    },
  };
}
