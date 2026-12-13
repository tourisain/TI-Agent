/**
 * 执行权限分级与审计的共享契约（主进程与界面都用这一份）。
 */

/** 权限档位：命令与文件读写的管控强度。 */
export type SandboxTier = 'read-only' | 'workspace' | 'full' | 'unrestricted';

export const SANDBOX_TIERS: readonly { id: SandboxTier; label: string; description: string }[] = [
  {
    id: 'read-only',
    label: '只读',
    description: '只允许读文件与查询命令；写入、删除、安装一律拦下。',
  },
  {
    id: 'workspace',
    label: '工作区',
    description: '读写限于项目目录，越界路径与破坏性命令拦下。',
  },
  {
    id: 'full',
    label: '完全',
    description:
      '路径与出网都不限（浏览器登录数据与本机凭据仍不可碰，TI Agent 自己的审计与配置目录只能读），内核沙箱也不套；破坏性命令仍拦下。',
  },
  {
    id: 'unrestricted',
    label: '不受限',
    description:
      '什么都能做：不再逐条询问，越界路径、出网与「永不触碰」清单都放行，破坏性命令也不拦，内核沙箱关闭。唯一例外是 TI Agent 自己的审计与配置目录 —— 写它等于改软件本身，这一档也不放行。审计记录仍然保留。',
  },
];

/** 不加限制的两档：路径与出网判定一律放行，内核沙箱也不套。 */
export function isUnlimited(tier: SandboxTier): boolean {
  return tier === 'full' || tier === 'unrestricted';
}

/** 默认档位：工作区（比完全档安全，日常够用）。 */
export const DEFAULT_SANDBOX_TIER: SandboxTier = 'workspace';

/**
 * AI 行为授权档位：AI 动手之前要不要先问用户。
 *
 * 与权限档位是两件事 —— 档位决定「允不允许」，授权档位决定「允许之前要不要问」。
 * 各档都禁的破坏性命令照旧硬拦，不受授权档位影响。
 * 语义参考 Claude Code 的 permission modes（manual / auto / bypass）。
 */
export type ApprovalMode = 'ask' | 'auto' | 'always';

export const APPROVAL_MODES: readonly ApprovalMode[] = ['ask', 'auto', 'always'];

/** 默认档位：智能授权（与 2.20 之前的行为一致，危险动作开始问）。 */
export const DEFAULT_APPROVAL_MODE: ApprovalMode = 'auto';

export const APPROVAL_MODE_LABEL: Record<ApprovalMode, string> = {
  ask: '主动询问',
  auto: '智能授权',
  always: '始终授权',
};

/** 输入框上的短标签（位置窄，只放两个字）。 */
export const APPROVAL_MODE_SHORT: Record<ApprovalMode, string> = {
  ask: '询问',
  auto: '智能',
  always: '始终',
};

export const APPROVAL_MODE_DESCRIPTION: Record<ApprovalMode, string> = {
  ask: 'AI 写文件、跑命令之前都先问你。',
  auto: '写文件直接做；命令里有写、删、装、提交这类动作时问你。',
  always: '不再询问，AI 直接动手（破坏性命令照旧拦下；不受限档除外）。',
};

/** 推给界面的授权确认请求。 */
export interface ApprovalRequest {
  id: string;
  sessionId: string | null;
  /** 动作类型：跑命令 / 写文件 / 改文件 / 截屏 / 上传本地文件到网页。 */
  kind: 'bash' | 'write' | 'edit' | 'screen' | 'upload' | 'install';
  /** 一句话说清要做什么。 */
  summary: string;
  /** 具体原因与影响面（由主进程按命令内容判定）：卡片上用来说明「会坏掉什么」。 */
  reason?: string;
  /** 命令全文或文件路径（可能很长，界面要能滚动）。 */
  target: string;
}

/** 内核沙箱档位：进程限额（默认）或 AppContainer（再加读隔离）。 */
export type KernelTier = 'job-limits' | 'appcontainer';

/** 内核沙箱能力：给设置页显示当前平台能不能启用内核级隔离。 */
export interface KernelSandboxView {
  platform: string;
  available: boolean;
  /** 内核后端：Windows 的 job-object（低完整性 + Job Object）、macOS 的 seatbelt。 */
  backend?: string;
  reason?: string;
}

/** 审计记录：Agent 每次动工具留一条，可追溯、可回滚。 */ export interface AuditEvent {
  id: string;
  /** ISO 时间。 */
  time: string;
  sessionId: string | null;
  /** 工具名：bash / read / write / edit / rollback。 */
  tool: string;
  /** 命令或路径的描述。 */
  target: string;
  /** 改文件时的绝对路径（可回滚的只有文件操作）。 */
  path?: string;
  /** 是否放行；false 表示被权限规则拦下。 */
  allowed: boolean;
  /** 被拦下的理由，或语法预检的结果。 */
  reason?: string;
  /** 命令的退出码。 */
  exitCode?: number;
  /** 耗时（毫秒）。 */
  durationMs?: number;
  /** 改文件前的原文（够小才带，回滚直接用它写回去）。 */
  before?: string;
  /** 没留原文时的指纹：大文件与密钥类文件只存哈希，用来核对「此后没再被改过」。 */
  beforeHash?: string;
  /** 改文件后原文的哈希。 */
  afterHash?: string;
}
