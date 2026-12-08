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
import { readSetting, writeSetting } from '../settings/prefs';
import { hasUnterminatedQuote } from './shell-lex';
import { noteApprovalPending, noteApprovalResolved } from './task-status';

export type ApprovalActionKind = 'bash' | 'write' | 'edit' | 'screen';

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
  const stored = readSetting(modeKey(sessionId));
  return APPROVAL_MODES.find((mode) => mode === stored) ?? 'auto';
}

export function writeApprovalMode(sessionId: string, mode: ApprovalMode): void {
  writeSetting(modeKey(sessionId), mode);
}

/** 命令里带写、删、装、提交这类副作用：智能授权下要问用户。 */
const SIDE_EFFECT_COMMANDS = [
  /\brm\b/,
  /\bmv\b/,
  /\bcp\b/,
  /\brmdir\b/,
  /\bmkdir\b/,
  /\btouch\b/,
  /\btee\b/,
  /\bsed\b[^\n]*-i/,
  /\bunzip\b/,
  /\btar\b[^\n]*\s-x/,
  /\bgit\b[^\n]*\b(commit|push|checkout|reset|clean|merge|rebase|stash|tag)\b/,
  /\bnpm\b[^\n]*\b(i|install|publish|uninstall)\b/,
  /\bpnpm\b[^\n]*\b(add|install|publish|remove)\b/,
  /\bpip\b[^\n]*\binstall\b/,
  /\bcurl\b[^\n]*\s(-o|--output)\b/,
  /\bwget\b[^\n]*\s(-O|--output-document)\b/,
];

/** 这个动作在智能授权下要不要问用户。 */
export function needsConfirmation(action: ApprovalAction): boolean {
  // 引号没闭合：路径边界判定会失效（词法器把余下全文吃进一个词），
  // 这种命令一律问用户 —— 看不懂的命令不能当成没有风险。
  if (action.kind === 'bash' && hasUnterminatedQuote(action.target)) return true;
  // 截屏的画面会随请求发给模型服务商：屏幕上的密钥、私密文档都跟着走，
  // 所以智能授权下也要问一句。
  if (action.kind === 'screen') return true;
  if (action.kind !== 'bash') return false;
  return SIDE_EFFECT_COMMANDS.some((pattern) => pattern.test(action.target));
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
        : 'AI 要写入一个文件';
  const approved = await requestApproval({
    sessionId,
    kind: action.kind,
    summary,
    target: action.target,
  });
  if (!approved) throw new Error('用户没有批准这个操作');
}
