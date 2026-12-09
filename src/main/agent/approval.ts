/**
 * AI 行为授权：AI 动手之前要不要先问用户。
 *
 * 与权限档位分工明确 —— 权限档位决定「允不允许」（越界路径、破坏性命令），
 * 授权档位决定「允许之前要不要问用户」。各档都禁的破坏性命令照旧硬拦。
 *
 * 语义参考 Claude Code 的 permission modes：
 * - ask（manual）：每个写文件、跑命令的动作都先问。
 * - auto：写文件直接做；命令里带写、删、装、提交这类副作用时问。
 * - always（bypass）：不再问。
 */
import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import type { ApprovalMode, ApprovalRequest } from '../../shared/permissions';
import { APPROVAL_MODES } from '../../shared/permissions';
import { readSetting, savedSandboxTier, writeSetting } from '../settings/prefs';
import { hasUnterminatedQuote } from './shell-lex';
import { noteApprovalPending, noteApprovalResolved } from './task-status';

export type ApprovalActionKind = 'bash' | 'write' | 'edit' | 'screen' | 'upload' | 'install';

/** 一次待确认的动作。 */
export interface ApprovalAction {
  kind: ApprovalActionKind;
  /** 命令全文或文件绝对路径。 */
  target: string;
}

/** 用户一直没回答时的兜底：按不批准处理，工具调用不能永远挂着。 */
const APPROVAL_TIMEOUT_MS = 120_000;

const clients = new Set<WebContents>();

/** 登记一个能收到确认请求的界面进程。 */
export function subscribeApprovalClient(client: WebContents): void {
  if (clients.has(client)) return;
  clients.add(client);
  client.once('destroyed', () => clients.delete(client));
}

/** 会话级授权档位：没设置过就是「智能授权」。 */
const modeKey = (sessionId: string) => `approval-mode:${sessionId}`;

export function readApprovalMode(sessionId: string): ApprovalMode {
  // 不受限档不逐条问。档位是全局设置、随时会改，所以在这里叠加而不是写进会话：
  // 写进去的话，在这个会话用过一次不受限档，之后切回别的档也再不会问，闸门就被永久关掉了。
  if (savedSandboxTier() === 'unrestricted') return 'always';
  const stored = readSetting(modeKey(sessionId));
  return APPROVAL_MODES.find((mode) => mode === stored) ?? 'auto';
}

export function writeApprovalMode(sessionId: string, mode: ApprovalMode): void {
  writeSetting(modeKey(sessionId), mode);
}

/** 命令里带写、删、装、提交这类副作用：智能授权下要问用户。
 *  每条都写明「做了什么」与「影响面」—— 确认卡片上要给用户判断依据，而不是只说「有副作用」。 */
const SIDE_EFFECT_COMMANDS: { pattern: RegExp; reason: string; impact: string }[] = [
  { pattern: /\brm\b/, reason: '删除文件或目录', impact: '删掉的内容不进回收站，无法撤销。' },
  {
    pattern: /\bmv\b/,
    reason: '移动或改名文件',
    impact: '原位置的文件会消失；覆盖同名文件时旧内容直接丢失。',
  },
  { pattern: /\bcp\b/, reason: '复制文件', impact: '目标位置的同名文件会被覆盖。' },
  { pattern: /\brmdir\b/, reason: '删除目录', impact: '目录连同里面的内容一起消失。' },
  { pattern: /\bmkdir\b/, reason: '创建目录', impact: '只在磁盘上新增目录，不改动已有内容。' },
  {
    pattern: /\btouch\b/,
    reason: '创建或更新文件时间戳',
    impact: '会新建空文件，或改掉已有文件的修改时间。',
  },
  { pattern: /\btee\b/, reason: '把输出写进文件', impact: '会覆盖目标文件的原有内容。' },
  {
    // Windows / PowerShell 的写删动词：上面的 Unix 词表在默认档下拦不到它们。
    pattern: /\b(?:Set|Add|Clear|Remove|New|Copy|Move|Rename)-(?:Content|Item|ItemProperty)\b/i,
    reason: '改动或删除文件（PowerShell 写入类命令）',
    impact: '会覆盖或删除目标文件的原有内容，删掉的不进回收站。',
  },
  {
    pattern: /\b(?:xcopy|robocopy|mklink)\b/i,
    reason: '批量复制文件或建链接',
    impact: '会往磁盘写入新文件，并可能覆盖同名文件。',
  },
  {
    // 重定向写文件；\>&2 这类 fd 复制不算，`echo x>a` 这种不带空格的也算。
    pattern: /(?:^|[^>=])>{1,2}(?!&)\s*\S/,
    reason: '把输出写进文件',
    impact: '会覆盖目标文件的原有内容，旧内容不进回收站。',
  },
  {
    pattern: /\bsed\b[^\n]*-i/,
    reason: '就地改写文件内容',
    impact: '文件的原文被直接替换，不保留备份。',
  },
  { pattern: /\bunzip\b/, reason: '解压文件', impact: '会往磁盘写入新文件，并可能覆盖同名文件。' },
  {
    pattern: /\btar\b[^\n]*\s-x/,
    reason: '解包压缩文件',
    impact: '会往磁盘写入新文件，并可能覆盖同名文件。',
  },
  {
    pattern: /\bgit\b[^\n]*\b(commit|push|checkout|reset|clean|merge|rebase|stash|tag)\b/,
    reason: '改动 git 状态（提交、推送、切换、重置、清理、合并、变基、暂存或打标签）',
    impact: '可能改写历史、丢掉未提交的改动，或把本机内容推到远端仓库。',
  },
  {
    pattern: /\bnpm\b[^\n]*\b(i|install|publish|uninstall)\b/,
    reason: '安装或发布 npm 包',
    impact: '会改动 node_modules 与锁文件；publish 会真的发到公共仓库。',
  },
  {
    pattern: /\bpnpm\b[^\n]*\b(add|install|publish|remove)\b/,
    reason: '安装或发布 pnpm 包',
    impact: '会改动 node_modules 与锁文件；publish 会真的发到公共仓库。',
  },
  {
    pattern: /\bpip\b[^\n]*\binstall\b/,
    reason: '安装 Python 包',
    impact: '会改动当前 Python 环境的包版本，可能影响其它项目。',
  },
  {
    pattern: /\bcurl\b[^\n]*\s(-o|--output)\b/,
    reason: '把网络内容下载到文件',
    impact: '会覆盖目标文件；下载来源的内容未经过检查。',
  },
  {
    pattern: /\bwget\b[^\n]*\s(-O|--output-document)\b/,
    reason: '把网络内容下载到文件',
    impact: '会覆盖目标文件；下载来源的内容未经过检查。',
  },
];

/** 这个动作在智能授权下要不要问用户。 */
export function needsConfirmation(action: ApprovalAction): boolean {
  // 引号没闭合：路径边界判定会失效（词法器把余下全文吃进一个词），
  // 这种命令一律问用户 —— 看不懂的命令不能当成没有风险。
  if (action.kind === 'bash' && hasUnterminatedQuote(action.target)) return true;
  // 截屏的画面会随请求发给模型服务商：屏幕上的密钥、私密文档都跟着走，
  // 上传则是把本机文件交给网页背后的网站（可能被保存、转发）。
  // 这两类都在智能授权下也要问一句。
  if (action.kind === 'screen' || action.kind === 'upload' || action.kind === 'install')
    return true;
  if (action.kind !== 'bash') return false;
  return SIDE_EFFECT_COMMANDS.some((rule) => rule.pattern.test(action.target));
}

/**
 * 这次确认的具体原因与影响面：卡片上要让人一眼看出「它到底要做什么、会坏掉什么」。
 * 没有命中已知副作用时返回 null（例如只因为引号没闭合才问的那类命令）。
 */
export function confirmationDetail(action: ApprovalAction): string | null {
  if (action.kind === 'screen')
    return '屏幕画面会随这一轮的请求发给模型服务商，屏幕上显示的内容都会一起发出去。';
  if (action.kind === 'upload')
    return '本机这个文件的内容会发给网页所在的网站，对方可能保存或转发它。';
  if (action.kind === 'install')
    return '会往本机写入并执行一个外部程序。哈希与发布者签名都对得上才会装，装错了可以在设置里卸载。';
  if (action.kind === 'write') return '会写入或覆盖这个文件；原有内容不保留备份。';
  if (action.kind === 'edit') return '会改写这个文件的内容；原有内容不保留备份。';
  if (action.kind !== 'bash') return null;
  const rule = SIDE_EFFECT_COMMANDS.find((item) => item.pattern.test(action.target));
  if (rule) return rule.reason + '：' + rule.impact;
  // 引号没闭合这类「看不懂」的命令：说不出具体副作用，但要如实说清为什么仍然要问。
  if (hasUnterminatedQuote(action.target))
    return '命令里的引号没有闭合，无法判断它究竟会动哪些文件，因此按有风险处理。';
  return null;
}

const pending = new Map<string, (approved: boolean) => void>();

/** 请用户确认；没有界面可问（用户不在）或用户不答，都按不批准处理。 */
export function requestApproval(request: Omit<ApprovalRequest, 'id'>): Promise<boolean> {
  if (!clients.size) return Promise.resolve(false);
  const id = randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve(false);
      noteApprovalResolved();
    }, APPROVAL_TIMEOUT_MS);
    pending.set(id, (approved) => {
      clearTimeout(timer);
      resolve(approved);
    });
    for (const client of clients)
      if (!client.isDestroyed()) client.send('agent:approval-request', { id, ...request });
    // 有人在等点头：状态要单独标出来（托盘、置顶条、锁屏提醒都靠它）。
    noteApprovalPending(request.sessionId ?? '', request.summary);
  });
}

/** 界面回话：同意或拒绝。 */
export function resolveApproval(id: string, approved: boolean): void {
  const resolve = pending.get(id);
  if (!resolve) return;
  pending.delete(id);
  resolve(approved);
  noteApprovalResolved();
}

/** 会话被中断时，把还挂着的确认请求一并拒绝，别让工具调用干等。 */
export function cancelPendingApprovals(): void {
  for (const [id, resolve] of pending) {
    pending.delete(id);
    resolve(false);
    noteApprovalResolved();
  }
}

/** 闸门：按会话档位决定是直接放行还是要用户点头。 */
export async function confirmAction(
  sessionId: string | null | undefined,
  action: ApprovalAction,
): Promise<void> {
  // 没有会话（内部调用）就没人可问，直接放行。
  if (!sessionId) return;
  const mode = readApprovalMode(sessionId);
  if (mode === 'always') return;
  if (mode === 'auto' && !needsConfirmation(action)) return;
  const summary =
    action.kind === 'bash'
      ? 'AI 要在终端执行一条命令'
      : action.kind === 'screen'
        ? '屏幕画面会随这一轮的请求发给模型服务商'
        : action.kind === 'upload'
          ? '这个文件的内容会发给网页所在的网站'
          : action.kind === 'install'
            ? '要下载并安装一个外部组件'
            : 'AI 要写入一个文件';
  const approved = await requestApproval({
    sessionId,
    kind: action.kind,
    summary,
    reason: confirmationDetail(action) ?? undefined,
    target: action.target,
  });
  if (!approved) throw new Error('用户没有批准这个操作');
}
