/**
 * 执行权限分级：命令与文件读写按档位管控。
 *
 * 三档：
 * - 只读：只允许读文件与查询类命令，写/删/装一律拦下。
 * - 工作区（默认）：读写限于项目目录（外加用户显式授权的目录），越界路径拦下。
 * - 完全：不加限制（保留此前的行为）。
 *
 * 边界要说清楚：这是**应用层的管控，不是内核沙箱**。命令仍可用 bash 绕开路径限制
 * （例如 cat 绝对路径），所以工作区档同时对命令做路径扫描。真正的进程级隔离在
 * Windows 桌面版没有低成本方案（Job Object 只管生命周期与资源配额，不管文件与网络；
 * 限路径要 AppContainer，而 Git Bash / node / npm 生态在 AppContainer 里基本跑不起来）。
 * 参照 Anthropic 的多层权限收敛：底层沙箱缺失时，至少把中间层（危险操作硬拦截）
 * 与上层（工具级权限）做实。
 */
import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { SandboxTier } from '../../shared/permissions';
import { isUnlimited } from '../../shared/permissions';
import { pathCandidates, shellWords } from './shell-lex';
import { publicUrl } from './url-guard';

/** 只读档禁掉的命令：写、删、装、改配置。 */
const WRITE_COMMANDS = [
  /\brm\b/,
  /\bmv\b/,
  /\bcp\b/,
  /\bmkdir\b/,
  /\brmdir\b/,
  /\bdel\b/,
  /\brename\b/,
  /\bchmod\b/,
  /\bchown\b/,
  /\bdd\b/,
  /\bmount\b/,
  /\btouch\b/,
  /\btee\b/,
  /\bsed\b[^\n]*-i/,
  // shell 重定向写文件（>&2 这类 fd 复制不算）。
  /(?:^|\s)(?:\d|&\d?)?>{1,2}(?!&)\s*\S/,
  // 从压缩包里解出文件。
  /\bunzip\b/,
  /\btar\b[^\n]*\s-x/,
  /\bgit\b[^\n]*\b(commit|push|checkout|reset|clean|merge|rebase|stash)\b/,
  /\bnpm\b[^\n]*\b(i|install|publish|uninstall)\b/,
  /\bpnpm\b[^\n]*\b(add|install|publish|remove)\b/,
  /\bpip\b[^\n]*\binstall\b/,
  /\bcurl\b[^\n]*\s(-o|--output)\b/,
  /\bwget\b[^\n]*\s(-O|--output-document)\b/,
];

/** 各档都禁的破坏性命令（与旧 denylist 同源）。 */
const DESTRUCTIVE_COMMANDS: { pattern: RegExp; reason: string }[] = [
  {
    pattern: /\brm\s+(-\w+\s+)*-[a-z]*[rf][a-z]*\s+(\/|\/\*|~|\$HOME)(\s|$)/i,
    reason: '递归删除根目录或家目录',
  },
  {
    pattern: /\b(del|rmdir|rd)\b[^\n]*\/(s|q)\b[^\n]*[a-z]:/i,
    reason: '递归删除整个磁盘',
  },
  { pattern: /\b(format|diskpart|fdisk|mkfs)\b/i, reason: '格式化磁盘' },
  { pattern: /\bdd\s+[^\n]*of=\/dev\//i, reason: '直接写裸设备' },
  { pattern: /:\(\)\s*\{[^}]*\|\s*:&\s*\}\s*;?\s*:/, reason: 'fork 炸弹' },
  { pattern: /\bchmod\s+(-R\s+)?777\s+\//i, reason: '把根目录权限改成任何人可写' },
];

export interface PathDecision {
  allowed: boolean;
  reason?: string;
  /** 给模型的下一步提示；不填就用默认的「允许的目录在哪」。 */
  hint?: string;
}

/** 路径是否落在根内（纯词法判定，不解析符号链接）。 */
function insideRoot(root: string, target: string): boolean {
  const rest = relative(root, target);
  if (rest === '' || rest.startsWith('..')) return false;
  return !isAbsolute(rest);
}

/** 真实路径：解析符号链接与 Windows 的 junction；解析不出来（不存在、无权限）返回 null。 */
function realPath(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** 目标的真实路径；目标还不存在（新文件）时取父目录的真实路径 + 文件名。 */
function realTarget(path: string): string | null {
  const direct = realPath(path);
  if (direct) return direct;
  const parent = realPath(dirname(path));
  return parent ? join(parent, basename(path)) : null;
}

/** 路径是否落在允许的根内。access=write 时只读档一律拒绝（项目目录内也不行）。 */
export function checkPath(
  tier: SandboxTier,
  roots: string[],
  path: string,
  access: 'read' | 'write' = 'read',
): PathDecision {
  if (isUnlimited(tier)) return { allowed: true };
  if (access === 'write' && tier === 'read-only')
    return { allowed: false, reason: '只读档不允许写入或删除文件' };
  const target = resolve(path);
  if (!roots.some((root) => insideRoot(resolve(root), target)))
    return {
      allowed: false,
      reason: `路径不在允许的目录内（${tier === 'read-only' ? '只读档' : '工作区档'}只允许：${roots.join('、')}）`,
    };
  // 词法在根内不代表真实位置在根内：符号链接与 junction 能把根内的路径指到根外
  // （Windows 的 node_modules 里就是 junction），read/write/edit 会跟着穿出去。
  const real = realTarget(target);
  const realRoots = roots.map((root) => realPath(resolve(root)));
  if (real && realRoots.some((root) => root !== null)) {
    if (realRoots.some((root) => root !== null && insideRoot(root, real))) return { allowed: true };
    return {
      allowed: false,
      reason: `路径经符号链接指向允许目录之外：${real}（${tier === 'read-only' ? '只读档' : '工作区档'}只允许：${roots.join('、')}）`,
    };
  }
  // 真实路径解析不出来（父目录不存在、权限不足等）：按词法判定放行，
  // 不能因为解析不了就把合法路径误判成越界。
  return { allowed: true };
}

/** 命令里出现的 http(s) 地址（引号与空白之外的部分）。 */
const URL_PATTERN = /https?:\/\/[^\s'"`<>|]+/gi;

/**
 * 命令里能不能访问外网：地址必须是公网的 http/https。
 *
 * 为什么命令也要查：web_fetch 有自己的出网边界，但 bash 没有 —— `curl http://169.254.169.254/…`
 * 这类内网与云元数据地址能直接问到。判定复用 web_fetch 那套（解析后全是公网地址才放行）。
 *
 * 完全档不加限制（用户自己选的），其它档一律走公网判定。
 */
export async function checkCommandUrls(tier: SandboxTier, command: string): Promise<PathDecision> {
  if (isUnlimited(tier)) return { allowed: true };
  for (const match of command.matchAll(URL_PATTERN)) {
    const raw = match[0];
    try {
      await publicUrl(raw);
    } catch (error) {
      return {
        allowed: false,
        reason: `命令里的地址不在允许访问的公网范围：${raw}（${
          error instanceof Error ? error.message : String(error)
        }）。只允许访问公网的 http/https 地址；本机与内网地址请改用应用内已配置的接口。`,
        hint: '换用公网地址，或说明这个地址为什么必须访问、需要用户先放行。',
      };
    }
  }
  return { allowed: true };
}

/**
 * 各档都禁的破坏性命令：与路径判定分开。
 *
 * 没有本地工作区可判时（远端会话的 MCP 工具）仍要拦住它们 —— 破坏性命令与目录边界无关。
 * 不受限档例外：用户明确选了「什么都能做」，连这类命令也放行（审计里照旧留痕）。
 */
export function checkDestructiveCommand(command: string, tier: SandboxTier): PathDecision {
  if (tier === 'unrestricted') return { allowed: true };
  for (const { pattern, reason } of DESTRUCTIVE_COMMANDS)
    if (pattern.test(command)) return { allowed: false, reason };
  return { allowed: true };
}

/** 命令是否放行。 */
export function checkCommand(tier: SandboxTier, roots: string[], command: string): PathDecision {
  const destructive = checkDestructiveCommand(command, tier);
  if (!destructive.allowed) return destructive;
  if (isUnlimited(tier)) return { allowed: true };
  if (tier === 'read-only')
    for (const pattern of WRITE_COMMANDS)
      if (pattern.test(command))
        return { allowed: false, reason: '只读档不允许写、删或安装类命令' };
  // 工作区档：命令里出现了允许根之外的绝对路径就拦下。
  //
  // 先按 shell 词法切词（引号里的空格属于路径），再判归属。
  // 按空格硬切会把 `C:\Program Files\x` 切成 `C:\Program` —— 本该放行的命令被误判成越界。
  for (const word of shellWords(command))
    for (const candidate of pathCandidates(word)) {
      if (candidate.length < 3) continue;
      const decision = checkPath(tier, roots, candidate);
      if (!decision.allowed)
        return {
          allowed: false,
          reason: `命令里出现允许目录之外的路径：${candidate}。允许的目录只有：${roots.join('、')}`,
        };
    }
  return { allowed: true };
}
