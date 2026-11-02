// MCP 页签的可测纯逻辑：args/env 文本解析、表单校验、编辑补丁与状态徽标映射。
// 视图契约（McpServerView）不携带 command/args/env，编辑表单因此采用"留空保持原值"的部分补丁。
import type { McpConnectionStatus } from '../../../../../shared/capabilities';
import { t } from '../../../../app/i18n';

export function parseArgsText(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** 每行一条 KEY=VALUE（值可为空）；格式错误时返回带行号的错误，env 为已收集部分（调用方先看 error）。 */
export function parseEnvText(text: string): { env: Record<string, string>; error: string | null } {
  const env: Record<string, string> = {};
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!.trim();
    if (!line) continue;
    const separator = line.indexOf('=');
    const key = separator < 0 ? '' : line.slice(0, separator).trim();
    if (!key)
      return {
        env,
        error: t('auto.f5f2b66d', '环境变量第 {{0}} 行应为 KEY=VALUE 格式', { 0: index + 1 }),
      };
    env[key] = line.slice(separator + 1).trim();
  }
  return { env, error: null };
}

export interface McpFormInput {
  name: string;
  command: string;
  argsText: string;
  envText: string;
}

export type McpFormParsed =
  | { ok: true; name: string; command: string; args: string[]; env: Record<string, string> }
  | { ok: false; error: string };

/**
 * 解析并校验表单：名称非空且不含空白字符；新建时 command 必填（编辑留空 = 保持原值）；
 * env 行必须为 KEY=VALUE。出错时返回可直接展示的错误文案。
 */
export function parseMcpForm(
  input: McpFormInput,
  options: { commandRequired: boolean },
): McpFormParsed {
  const name = input.name.trim();
  if (!name) return { ok: false, error: t('auto.e8365416', '名称不能为空') };
  if (/\s/.test(name)) return { ok: false, error: t('auto.01c1d7ac', '名称不能包含空格') };
  const command = input.command.trim();
  if (!command && options.commandRequired)
    return { ok: false, error: t('auto.b3e03ae6', 'command 不能为空') };
  const { env, error } = parseEnvText(input.envText);
  if (error) return { ok: false, error };
  return { ok: true, name, command, args: parseArgsText(input.argsText), env };
}

export interface McpUpdatePatch {
  name: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

/** 编辑表单 → updateMcpServer 补丁：command/args/env 留空即不发送（保持原值）。 */
export function mcpUpdatePatch(parsed: {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}): McpUpdatePatch {
  const patch: McpUpdatePatch = { name: parsed.name };
  if (parsed.command) patch.command = parsed.command;
  if (parsed.args.length > 0) patch.args = parsed.args;
  if (Object.keys(parsed.env).length > 0) patch.env = parsed.env;
  return patch;
}

/** 常用 MCP 服务器预置：命令与参数对着各项目官方文档核过，省得用户照着抄。 */
export interface McpPreset {
  id: string;
  label: string;
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  /** 用之前得先备好的东西（驱动、API key…）。 */
  requires: string;
}

/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
export const MCP_PRESETS = (): McpPreset[] => [
  {
    id: 'cua-driver',
    label: t('auto.cffe9316', 'Cua Driver（操作桌面）'),
    name: 'cua-driver',
    command: 'cua-driver',
    args: ['mcp'],
    env: {},
    requires: t(
      'auto.e39d0b0d',
      '先装驱动：Windows 执行 irm https://cua.ai/driver/install.ps1 | iex',
    ),
  },
  {
    id: 'tavily',
    label: t('auto.c59d0ae7', 'Tavily 搜索'),
    name: 'tavily',
    command: 'npx',
    args: ['-y', 'tavily-mcp'],
    env: { TAVILY_API_KEY: '' },
    requires: t('auto.7130033a', '需要 Tavily 的 API key'),
  },
  {
    id: 'brave',
    label: t('auto.c3e72bb5', 'Brave 搜索'),
    name: 'brave-search',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-brave-search'],
    env: { BRAVE_API_KEY: '' },
    requires: t('auto.7bd141af', '需要 Brave Search 的 API key'),
  },
  {
    id: 'context-mode',
    label: t('auto.e3bed61d', 'Context Mode（上下文瘦身）'),
    name: 'context-mode',
    command: 'npx',
    args: ['-y', 'context-mode'],
    env: {},
    requires: t(
      'auto.f951b4f3',
      '需要 Node ≥ 22.5（系统 Node，或开启 TI Agent 的包能力后用它自带的 Node）；也可先 npm install -g context-mode 再把命令填成 context-mode',
    ),
  },
];

/** 预置 → 表单文本：参数每行一个，环境变量每行 KEY=VALUE。 */
export function presetToForm(preset: McpPreset): {
  name: string;
  command: string;
  argsText: string;
  envText: string;
} {
  return {
    name: preset.name,
    command: preset.command,
    argsText: preset.args.join('\n'),
    envText: Object.entries(preset.env)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n'),
  };
}

export interface McpStatusBadge {
  /** 徽标文案；connected 带工具数（未知时省略）。 */
  label: string;
  /** 状态点颜色；connecting 用旋转图标代替圆点。 */
  dotClass: string;
  spin: boolean;
}

export function mcpStatusBadge(
  status: McpConnectionStatus,
  toolCount: number | null,
): McpStatusBadge {
  switch (status) {
    case 'connecting':
      return { label: t('auto.a898478b', '连接中'), dotClass: 'text-muted-foreground', spin: true };
    case 'connected':
      return {
        label:
          toolCount === null
            ? t('auto.5be0323e', '已连接')
            : t('auto.6bacb4a9', '已连接 · {{0}} 个工具', { 0: toolCount }),
        dotClass: 'bg-success',
        spin: false,
      };
    case 'disconnected':
      return {
        label: t('auto.3d52574c', '未连接'),
        dotClass: 'bg-muted-foreground/40',
        spin: false,
      };
    case 'error':
      return { label: t('auto.89c4766a', '连接失败'), dotClass: 'bg-destructive', spin: false };
  }
}
