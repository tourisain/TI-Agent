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
import { isIP } from 'node:net';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { SandboxTier } from '../../shared/permissions';
import { isUnlimited } from '../../shared/permissions';
import { pathCandidates, relativePathCandidates, shellWords } from './shell-lex';
import { publicHost, publicUrl } from './url-guard';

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
  // shell 重定向写文件（>&2 这类 fd 复制不算）。`echo x>a` 这种不带空格的也拦。
  /(?:^|[^>=])>{1,2}(?!&)\s*\S/,
  // Windows / PowerShell 的写删动词：Unix 词表之外的另一半。
  /\b(?:Set|Add|Clear|Remove|New|Copy|Move|Rename)-(?:Content|Item|ItemProperty)\b/i,
  /\b(?:xcopy|robocopy|mklink)\b/i,
  /\b(?:erase|rd|ren|move|copy)\b/i,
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

/**
 * 从原始命令文本里挑 Windows 路径。
 *
 * 切词是 POSIX 语义（反斜杠是转义符，与 bash 一致），`C:\work\a.txt` 到那里已经是
 * `C:worka.txt`。路径判定要判的是用户打算访问什么，所以这里按原文再挑一遍。
 * 盘符要求前面是行首、空白或引号 —— 否则 `http://x` 里的 `p://x` 会被当成路径。
 */
export function windowsPathCandidates(command: string): string[] {
  const found: string[] = [];
  for (const match of command.matchAll(/(?:^|[\s"'(])([A-Za-z]:[\\/][^\s"'|&;<>()]*)/g))
    found.push(match[1]!);
  for (const match of command.matchAll(/(?:^|[\s"'(])(\.\.?[\\/][^\s"'|&;<>()]*)/g))
    found.push(match[1]!);
  return found;
}

/**
 * 档位拒绝之后的下一步。
 *
 * 档位是用户自己的选择，模型不能自己改，所以提示只说「怎么改、或者怎么办」——
 * 原来只回一句「只读档不允许写」，模型要么原样重试，要么干脆放弃这一轮。
 */
const READ_ONLY_HINT =
  '需要写入、删除或安装的话，把执行权限改成「工作区」或更高（设置 › 执行权限），或者请用户自己跑这条命令。';
const OUT_OF_ROOTS_HINT =
  '把文件放进允许的目录再操作，或改用其中的相对路径；确实要越界，就在设置 › 执行权限里把档位调成「完全」。';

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

/**
 * 永不触碰的路径：与档位无关（受限档之外也生效）。
 *
 * roots 管「能碰什么」，这份清单管「永远不能碰什么」，两者独立：它们装的是别处的登录态与
 * 本机凭据，命令或文件工具读到就等于把用户的账号交出去 —— 授权范围再宽也不该覆盖。
 * 不受限档例外：用户明确选了「什么都能做」。
 * shortcut: 只认字面绝对路径；Git Bash 的 /c/… 写法与环境变量展开后的路径判不到（与 roots 同一限制）。
 */
export function neverTouchPaths(): { path: string; label: string }[] {
  const items: { path: string; label: string }[] = [];
  const add = (base: string | undefined, label: string, ...rest: string[]) => {
    if (base) items.push({ path: join(base, ...rest), label });
  };
  const local = process.env.LOCALAPPDATA;
  const roaming = process.env.APPDATA;
  const home = process.env.USERPROFILE ?? process.env.HOME;
  // 浏览器用户数据：Cookie 与会话令牌都在里面。
  add(local, '浏览器登录数据', 'Google', 'Chrome', 'User Data');
  add(local, '浏览器登录数据', 'Microsoft', 'Edge', 'User Data');
  add(roaming, '浏览器登录数据', 'Mozilla', 'Firefox', 'Profiles');
  // 系统凭据库：保存的密码与凭据。
  add(roaming, '本机凭据库', 'Microsoft', 'Credentials');
  add(local, '本机凭据库', 'Microsoft', 'Credentials');
  // TI Agent 自己的模型服务密钥：模型不该绕过接口去读它。
  add(roaming, 'TI Agent 的模型密钥', 'ti-agent', 'llm-providers.bin');
  // POSIX 侧（代码保留，Windows 不分发）。
  add(home, '浏览器登录数据', 'Library', 'Application Support', 'Google', 'Chrome');
  add(home, '浏览器登录数据', '.config', 'google-chrome');
  add(home, '浏览器登录数据', 'Library', 'Application Support', 'Firefox', 'Profiles');
  add(home, '浏览器登录数据', '.mozilla', 'firefox');
  add(
    home,
    'TI Agent 的模型密钥',
    'Library',
    'Application Support',
    'ti-agent',
    'llm-providers.bin',
  );
  add(home, 'TI Agent 的模型密钥', '.config', 'ti-agent', 'llm-providers.bin');
  return items;
}

/** 目标是否落在某个规则路径内（相等也算）。 */
function covers(rule: string, target: string): boolean {
  const rest = relative(rule, target);
  return rest === '' || (!rest.startsWith('..') && !isAbsolute(rest));
}

/** 路径是否命中「永不触碰」清单；命中返回命中项，不受限档恒为 null。 */
export function neverTouchHit(
  tier: SandboxTier,
  path: string,
): { path: string; label: string } | null {
  if (tier === 'unrestricted') return null;
  const target = resolve(path);
  const real = realTarget(target);
  for (const item of neverTouchPaths()) {
    if (covers(item.path, target) || (real !== null && covers(item.path, real))) return item;
  }
  return null;
}

/**
 * TI Agent 自己的状态目录：审计日志、MCP 配置与桥接脚本、模型密钥、会话记录。
 *
 * 这些不是工作区。写进去的每一份文件都会在下一次启动时被加载或执行 —— 改一份
 * `mcp/config.json` 等于让下次启动跑任意命令，删一条审计等于让取证失效。
 *
 * 所以写入与删除一律拒绝，**与档位无关**：连「不受限」档也不放行。那一档的意思是
 * 「什么都能做」，不包括「改软件自己」。读取仍然允许 —— 排查问题要看审计与配置。
 * shortcut: 只认字面路径，`$env:APPDATA\…` 这类命令里的变量展开判不到（与 roots 同一限制）。
 */
export function selfStatePaths(): { path: string; label: string }[] {
  const items: { path: string; label: string }[] = [];
  const add = (base: string | undefined, ...rest: string[]) => {
    if (base)
      items.push({ path: join(base, ...rest), label: '审计、MCP 配置、会话记录与模型密钥' });
  };
  const roaming = process.env.APPDATA;
  const home = process.env.USERPROFILE ?? process.env.HOME;
  // Windows：userData 就是 %APPDATA%\ti-agent。
  add(roaming, 'ti-agent');
  // Pi 内核自己的目录（用户级配置与会话）。
  add(home, '.pi');
  add(home, '.config', 'ti-agent');
  add(home, 'Library', 'Application Support', 'ti-agent');
  return items;
}

/** 路径是否落在自身状态目录里；命中返回命中项。与档位无关。 */
export function selfStateHit(path: string): { path: string; label: string } | null {
  const target = resolve(path);
  const real = realTarget(target);
  for (const item of selfStatePaths())
    if (covers(item.path, target) || (real !== null && covers(item.path, real))) return item;
  return null;
}

/** 自身状态目录的写入拒绝文案：理由 + 下一步。 */
const SELF_STATE_HINT =
  '这里装着软件自己的审计与配置，写进去等于改软件本身：要改这些请用设置 › 相应页面，或让用户自己在文件管理器里改；需要一份工作副本就先复制到项目目录。';

/** 路径是否落在允许的根内。access=write 时只读档一律拒绝（项目目录内也不行）。 */
export function checkPath(
  tier: SandboxTier,
  roots: string[],
  path: string,
  access: 'read' | 'write' = 'read',
): PathDecision {
  // 先判永不触碰：它与档位无关，所以必须排在「不限档直接放行」之前。
  const never = neverTouchHit(tier, path);
  if (never)
    return {
      allowed: false,
      reason: `路径在「永不触碰」清单里（${never.label}）：${never.path}。它装着别处的登录态或本机凭据，任何档位都不允许读写；确实要处理它的话，先复制一份到项目目录再操作。`,
    };
  // 自身状态目录：写与删一律拒绝，且必须排在「不限档直接放行」之前。
  if (access === 'write') {
    const self = selfStateHit(path);
    if (self)
      return {
        allowed: false,
        reason: `这是 TI Agent 自己的状态目录（${self.label}）：${self.path}`,
        hint: SELF_STATE_HINT,
      };
  }
  if (isUnlimited(tier)) return { allowed: true };
  if (access === 'write' && tier === 'read-only')
    return { allowed: false, reason: '只读档不允许写入或删除文件', hint: READ_ONLY_HINT };
  const target = resolve(path);
  if (!roots.some((root) => insideRoot(resolve(root), target)))
    return {
      allowed: false,
      reason: `路径不在允许的目录内（${tier === 'read-only' ? '只读档' : '工作区档'}只允许：${roots.join('、')}）`,
      hint: OUT_OF_ROOTS_HINT,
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
      hint: '把文件复制到允许目录里再处理，或直接操作链接指向的真实文件所在的允许目录。',
    };
  }
  // 真实路径解析不出来（父目录不存在、权限不足等）：按词法判定放行，
  // 不能因为解析不了就把合法路径误判成越界。
  return { allowed: true };
}

/** 命令里出现的 http(s) 地址（引号与空白之外的部分）。 */
const URL_PATTERN = /https?:\/\/[^\s'"`<>|]+/gi;

/** 位置参数就是主机的命令：ping / nslookup / tracert 这类。 */
const HOST_COMMANDS = new Set([
  'ping',
  'nslookup',
  'tracert',
  'traceroute',
  'dig',
  'host',
  'telnet',
  'test-netconnection',
]);

/** 位置参数是 URL 的命令：带协议的 URL 已由 URL_PATTERN 覆盖，这里只补裸 IP。 */
const URL_COMMANDS = new Set([
  'curl',
  'wget',
  'invoke-webrequest',
  'invoke-restmethod',
  'iwr',
  'irm',
]);

/** 从一个词里取出 IP 字面量（可带 user@、路径与端口）；不是 IP 返回 null。 */
function ipOf(token: string): string | null {
  const authority = token
    .replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//, '')
    .split(/[/?#]/)[0]!
    .replace(/^.*@/, '');
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(authority);
  const host = bracketed ? bracketed[1]! : authority.replace(/:\d+$/, '');
  return isIP(host) ? host : null;
}

/**
 * 命令里不带协议的网络目标：ping / nslookup 的主机参数，以及任意位置的裸 IP。
 *
 * 只有出现网络命令时才查裸 IP —— 否则 `npm i pkg@1.2.3.4` 里的版本号会被当成地址。
 * shortcut: 变量、命令替换与脚本内部发起的请求判不到（`curl $URL`、`node -e "fetch(…)"`）；
 *           真正兜底要 OS 级网络策略（MXC 那类，因遥测未接）。
 */
function networkTargets(command: string): string[] {
  const words = shellWords(command).map((word) => word.text);
  const targets = new Set<string>();
  let sawNetworkCommand = false;
  for (let index = 0; index < words.length; index += 1) {
    const name = basename(words[index]!)
      .toLowerCase()
      .replace(/\.exe$/, '');
    const hostFirst = HOST_COMMANDS.has(name);
    if (!hostFirst && !URL_COMMANDS.has(name)) continue;
    sawNetworkCommand = true;
    if (!hostFirst) continue;
    // 第一个非选项、非数字的位置参数就是主机（`ping -n 4 1.2.3.4`、`dig +short example.com`）。
    for (let next = index + 1; next < words.length; next += 1) {
      const word = words[next]!;
      if (
        word.startsWith('-') ||
        word.startsWith('+') ||
        word.startsWith('@') ||
        /^\d+$/.test(word)
      )
        continue;
      if (/^[A-Za-z0-9._-]+$/.test(word)) targets.add(word);
      break;
    }
  }
  if (sawNetworkCommand)
    for (const word of words) {
      const ip = ipOf(word);
      if (ip) targets.add(ip);
    }
  return [...targets];
}

/**
 * 命令里能不能访问外网：地址与网络目标都必须是公网的。
 *
 * 为什么命令也要查：web_fetch 有自己的出网边界，但 bash 没有 —— `curl http://169.254.169.254/…`
 * 这类内网与云元数据地址能直接问到。判定复用 web_fetch 那套（解析后全是公网地址才放行）。
 * 不带协议的目标（`ping 169.254.169.254`、`curl 10.0.0.5/admin`）走同一条主机判定。
 *
 * 完全档不加限制（用户自己选的），其它档一律走公网判定。
 */
export async function checkCommandUrls(tier: SandboxTier, command: string): Promise<PathDecision> {
  if (isUnlimited(tier)) return { allowed: true };
  const deny = (target: string, error: unknown): PathDecision => ({
    allowed: false,
    reason: `命令里的地址不在允许访问的公网范围：${target}（${
      error instanceof Error ? error.message : String(error)
    }）。只允许访问公网的 http/https 地址；本机与内网地址请改用应用内已配置的接口。`,
    hint: '换用公网地址；确实要访问本机或内网服务，就在设置 › 执行权限里把档位调成「完全」。',
  });
  for (const match of command.matchAll(URL_PATTERN)) {
    try {
      await publicUrl(match[0]);
    } catch (error) {
      return deny(match[0], error);
    }
  }
  for (const target of networkTargets(command)) {
    try {
      await publicHost(target);
    } catch (error) {
      return deny(target, error);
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
    if (pattern.test(command))
      return {
        allowed: false,
        reason,
        hint: '各档都硬拦这类命令：换成范围更小的写法（写明具体目录与文件名）再做。',
      };
  return { allowed: true };
}

/** 命令里出现的绝对路径候选（太短的不算路径）。 */
function commandPathCandidates(command: string): string[] {
  const out: string[] = [];
  for (const word of shellWords(command))
    for (const candidate of pathCandidates(word)) if (candidate.length >= 3) out.push(candidate);
  return out;
}

/** 命令是否放行。 */
export function checkCommand(tier: SandboxTier, roots: string[], command: string): PathDecision {
  const destructive = checkDestructiveCommand(command, tier);
  if (!destructive.allowed) return destructive;
  const candidates = commandPathCandidates(command);
  // 永不触碰清单与档位无关：不限档不判 roots，但这份清单照旧拦（不受限档在 neverTouchHit 里放行）。
  for (const candidate of candidates) {
    const never = neverTouchHit(tier, candidate);
    if (never)
      return {
        allowed: false,
        reason: `命令里出现「永不触碰」的路径（${never.label}）：${candidate}。它装着别处的登录态或本机凭据。`,
        hint: '先把它复制到项目目录，再在项目里处理。',
      };
  }
  // 命令里出现自身状态目录、又带着写/删类动词：与档位无关地拒绝（「不受限」档也不放行）。
  if (WRITE_COMMANDS.some((pattern) => pattern.test(command)))
    for (const candidate of [...candidates, ...windowsPathCandidates(command)]) {
      const self = selfStateHit(candidate);
      if (self)
        return {
          allowed: false,
          reason: `命令要改的是 TI Agent 自己的状态目录（${self.label}）：${candidate}`,
          hint: SELF_STATE_HINT,
        };
    }
  if (isUnlimited(tier)) return { allowed: true };
  if (tier === 'read-only')
    for (const pattern of WRITE_COMMANDS)
      if (pattern.test(command))
        return {
          allowed: false,
          reason: '只读档不允许写、删或安装类命令',
          hint: READ_ONLY_HINT,
        };
  // 工作区档：命令里出现了允许根之外的绝对路径就拦下。
  //
  // 先按 shell 词法切词（引号里的空格属于路径），再判归属。
  // 按空格硬切会把 `C:\Program Files\x` 切成 `C:\Program` —— 本该放行的命令被误判成越界。
  //
  // 相对路径同样要判：`cat ..\..\Users\x\.ssh\id_rsa` 里一个绝对路径都没有，
  // 但按工作目录一归一就跑到允许根之外了。基准取第一个允许根（会话的工作目录）。
  const base = roots[0] ?? process.cwd();
  const deny = (candidate: string) => {
    if (candidate.length < 3) return null;
    const decision = checkPath(tier, roots, candidate);
    if (decision.allowed) return null;
    return {
      allowed: false as const,
      reason: `命令里出现允许目录之外的路径：${candidate}。允许的目录只有：${roots.join('、')}`,
      hint: OUT_OF_ROOTS_HINT,
    };
  };
  for (const word of shellWords(command)) {
    const absolute = pathCandidates(word);
    const targets = absolute.length
      ? absolute
      : relativePathCandidates(word).map((item) => resolve(base, item));
    for (const candidate of targets) {
      const denied = deny(candidate);
      if (denied) return denied;
    }
  }
  // 切词按 POSIX 转义走（`C:\x` 会变成 `C:x`，bash 也是这样），所以 Windows 路径
  // 还要从原始文本里单独挑一遍：裸写的绝对路径与 `..\..\x` 在切词结果里已经认不出来了。
  for (const raw of windowsPathCandidates(command)) {
    const denied = deny(/^[A-Za-z]:[\\/]/.test(raw) ? raw : resolve(base, raw));
    if (denied) return denied;
  }
  return { allowed: true };
}
