// MCP 页签的可测纯逻辑：args/env 文本解析、表单校验（两种传输）、编辑补丁与状态徽标映射。
// 视图契约（McpServerView）不携带 command/args/env/token，编辑表单因此采用"留空保持原值"的部分补丁。
import type {
  McpConnectionStatus,
  McpRegistryEntry,
  McpTransportType,
} from '../../../../../shared/capabilities';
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
  /** 传输方式：stdio 走本地命令，http 走远程地址。 */
  type: McpTransportType;
  command: string;
  argsText: string;
  envText: string;
  url: string;
  token: string;
}

/** 校验通过后的表单结果：按传输方式只带该方式用得上的字段。 */
export type McpFormOk =
  | {
      ok: true;
      name: string;
      type: 'stdio';
      command: string;
      args: string[];
      env: Record<string, string>;
    }
  | { ok: true; name: string; type: 'http'; url: string; token: string };

export type McpFormParsed = McpFormOk | { ok: false; error: string };

/**
 * 远程地址：必须 https；本机回环允许 http（自签的本地服务常见，明文发到公网不行）。
 * 规则与主进程一致，界面先拦一道，少一次 IPC 往返。地址没问题返回 null，有问题返回错误文案。
 */
function parseMcpUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return t('settings.mcpUrlInvalid', '地址格式不对');
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback))
    return t('settings.mcpUrlNotHttps', '远程 MCP 服务器必须用 https 地址（本机回环可以用 http）');
  return null;
}

/**
 * 解析并校验表单：名称非空且不含空白字符；按传输方式校验连接配置
 * （stdio 要 command，http 要 https 地址）；env 行必须为 KEY=VALUE。
 * 新建时必填项不能留空，编辑留空 = 保持原值。出错时返回可直接展示的错误文案。
 */
export function parseMcpForm(input: McpFormInput, options: { create: boolean }): McpFormParsed {
  const name = input.name.trim();
  if (!name) return { ok: false, error: t('auto.e8365416', '名称不能为空') };
  if (/\s/.test(name)) return { ok: false, error: t('auto.01c1d7ac', '名称不能包含空格') };
  if (input.type === 'http') {
    const url = input.url.trim();
    if (!url) {
      // 编辑时地址已回填，留空 = 保持原值；新建时地址必填。
      if (options.create)
        return { ok: false, error: t('settings.mcpUrlRequired', '远程 MCP 服务器要填地址') };
      return { ok: true, name, type: 'http', url: '', token: input.token.trim() };
    }
    const invalid = parseMcpUrl(url);
    if (invalid) return { ok: false, error: invalid };
    return { ok: true, name, type: 'http', url, token: input.token.trim() };
  }
  const command = input.command.trim();
  if (!command && options.create)
    return { ok: false, error: t('auto.b3e03ae6', 'command 不能为空') };
  const { env, error } = parseEnvText(input.envText);
  if (error) return { ok: false, error };
  return { ok: true, name, type: 'stdio', command, args: parseArgsText(input.argsText), env };
}

export interface McpUpdatePatch {
  name: string;
  type?: McpTransportType;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  token?: string;
}

/** 编辑表单 → updateMcpServer 补丁：留空的字段不进补丁（保持原值）；传输方式是二选一，总要带上。 */
export function mcpUpdatePatch(parsed: McpFormOk): McpUpdatePatch {
  const patch: McpUpdatePatch = { name: parsed.name, type: parsed.type };
  if (parsed.type === 'stdio') {
    if (parsed.command) patch.command = parsed.command;
    if (parsed.args.length > 0) patch.args = parsed.args;
    if (Object.keys(parsed.env).length > 0) patch.env = parsed.env;
  } else {
    if (parsed.url) patch.url = parsed.url;
    if (parsed.token) patch.token = parsed.token;
  }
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
      '先装驱动：让 Agent 执行 computer_use_setup（会先弹一次带哈希与签名校验的授权），或按官方脚本手动装',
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
export function presetToForm(preset: McpPreset): McpFormInput {
  return {
    name: preset.name,
    type: 'stdio',
    command: preset.command,
    argsText: preset.args.join('\n'),
    envText: Object.entries(preset.env)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n'),
    url: '',
    token: '',
  };
}

/**
 * registry 条目 → addMcpServer 配置：required 的环境变量给空串占位（值要用户自己填），
 * 非 required 的不给 —— 目录里列的可选变量填错了反而起不来。
 */
export function registryEntryConfig(entry: McpRegistryEntry): {
  name: string;
  type: McpTransportType;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
} {
  if (entry.type === 'http')
    return { name: entry.suggestedName, type: 'http', url: entry.url ?? '' };
  const env: Record<string, string> = {};
  for (const item of entry.env ?? []) if (item.required) env[item.name] = '';
  return {
    name: entry.suggestedName,
    type: 'stdio',
    command: entry.command ?? '',
    args: entry.args ?? [],
    env,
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
