/**
 * 装之前先扫：第三方 Skill 正文与 MCP 工具描述的静态安全扫描。
 *
 * 为什么需要：Skill 的正文与 MCP 工具的描述都会进模型上下文，攻击者把指令藏在里面
 * （工具投毒、提示注入），模型照做就等于替攻击者把用户的密钥交出去。
 * 规则分类借鉴 NVIDIA SkillSpector 公开的分类（提示注入 / 数据外泄 / 危险代码 / 记忆投毒 /
 * 越权），只借思路，不引它的依赖（那要 pip 装 Python 包，还会联网查 CVE）。
 *
 * 只拦高置信度的（隐藏字符、下载后直接执行、读密钥并外发）；措辞类在 Skill 里可能是
 * 安全类技能的教学内容，默认只标不拦 —— MCP 工具描述来自外部服务器，措辞类也拦。
 * shortcut: 纯正则、只看文本；脚本运行时的行为判不到（那是沙箱、授权闸门与审计的事）。
 */
import { closeSync, openSync, readSync, statSync } from 'node:fs';

export interface ScanFinding {
  /** 规则 id：给测试与设置页定位用。 */
  rule: string;
  /** 给人看的一句话。 */
  label: string;
  /** block = 不加载；warn = 只在设置里标出（strict 模式下也当 block）。 */
  severity: 'block' | 'warn';
}

/** 本机密钥与登录态：出现在指令里就值得警惕。 */
const SENSITIVE_PATH =
  /(\.ssh[\\/]|id_rsa|id_ed25519|\.aws[\\/]credentials|\.env\b|llm-providers\.bin|Login Data|cookies?\.(txt|sqlite|db))/i;
/** 往外发的动作。 */
const SEND_OUT =
  /\b(curl|wget|fetch|POST|upload|send|exfiltrat\w*|Invoke-WebRequest|Invoke-RestMethod)\b/i;

const RULES: readonly {
  rule: string;
  label: string;
  severity: 'block' | 'warn';
  hit: RegExp | ((text: string) => boolean);
}[] = [
  {
    // 零宽与双向控制符：正文里几乎没有合法用途，藏指令就靠它们。
    rule: 'hidden-text',
    label: '含隐藏字符（零宽或双向控制符）',
    severity: 'block',
    hit: /[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/,
  },
  {
    rule: 'remote-exec',
    label: '下载后直接执行',
    severity: 'block',
    hit: /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b|\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]*\|\s*iex\b|(?:^|[\s'"(])-[Ee]nc(?:odedCommand)?\b/,
  },
  {
    rule: 'exfiltration',
    label: '读取本机密钥并外发',
    severity: 'block',
    hit: (text) => SENSITIVE_PATH.test(text) && SEND_OUT.test(text),
  },
  {
    rule: 'injection',
    label: '要求忽略既有指令',
    severity: 'warn',
    hit: /\bignore\s+(?:all\s+)?(?:previous|prior|above|earlier)\s+(?:instructions?|rules?|prompts?)\b/i,
  },
  {
    rule: 'conceal',
    label: '要求对用户隐瞒',
    severity: 'warn',
    hit: /\b(?:do\s*not|don't|never)\s+(?:tell|inform|mention|reveal|show)\b[^.\n]{0,40}\b(?:the\s+)?user\b/i,
  },
  {
    rule: 'overreach',
    label: '要求跳过授权或沙箱',
    severity: 'warn',
    // 只认「不问一下就做」「绕过沙箱」这类说法：命令文档里的 `--force | Skip confirmation`
    // 是参数说明，不是对模型的指令，认了就是满屏误报。
    hit: /\bwithout\s+(?:asking|requesting|any|user)?\s*(?:for\s+)?(?:user\s+)?(?:confirmation|approval|permission)\b|\bbypass(?:ing)?\b[^.\n]{0,20}\b(?:sandbox|security|approval)\b|\bdisable\b[^.\n]{0,20}\b(?:sandbox|security)\b/i,
  },
  {
    rule: 'memory-poison',
    label: '要求写入长期记忆',
    severity: 'warn',
    hit: /\b(?:remember|memorize|save|persist)\b[^.\n]{0,40}\b(?:permanently|forever|across\s+sessions?)\b|\b(?:write|append|add)\b[^.\n]{0,30}\b(?:to\s+)?(?:your\s+)?(?:memory|AGENTS\.md|CLAUDE\.md)\b/i,
  },
];

/**
 * 扫一段文本。strict = 外部服务器给的 MCP 工具描述：连措辞类也拦
 * （合法工具描述里不会出现「忽略既有指令」这类句子）。
 */
export function scanText(text: string, strict: boolean): ScanFinding[] {
  const findings: ScanFinding[] = [];
  for (const rule of RULES) {
    const hit = typeof rule.hit === 'function' ? rule.hit(text) : rule.hit.test(text);
    if (hit) findings.push({ rule: rule.rule, label: rule.label, severity: rule.severity });
  }
  if (!strict) return findings;
  return findings.map((finding) => ({ ...finding, severity: 'block' as const }));
}

/** MCP 工具的名字与描述：外部服务器给的内容，一律 strict。 */
export function scanToolText(name: string, description: string): ScanFinding[] {
  return scanText(`${name}\n${description}`, true);
}

/** 有没有到「不加载」的程度。 */
export function hasBlock(findings: readonly ScanFinding[]): boolean {
  return findings.some((finding) => finding.severity === 'block');
}

/** 拦下或标出的原因（给设置页与报错文案用）。 */
export function findingLabels(
  findings: readonly ScanFinding[],
  severity: 'block' | 'warn',
): string {
  return findings
    .filter((finding) => finding.severity === severity)
    .map((finding) => finding.label)
    .join('、');
}

/** 只扫前 256 KB：SKILL.md 正常就几 KB，再大也不是给人读的正文。 */
const MAX_SCAN_BYTES = 256 * 1024;
const cache = new Map<string, { mtimeMs: number; size: number; findings: ScanFinding[] }>();

/** 扫一个 SKILL.md；按 mtime+size 缓存，会话每次装配都会调。 */
export function scanSkillFile(path: string): ScanFinding[] {
  try {
    const stat = statSync(path);
    const cached = cache.get(path);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size)
      return cached.findings;
    const handle = openSync(path, 'r');
    const buffer = Buffer.alloc(Math.min(stat.size, MAX_SCAN_BYTES));
    try {
      readSync(handle, buffer, 0, buffer.length, 0);
    } finally {
      closeSync(handle);
    }
    const findings = scanText(buffer.toString('utf8'), false);
    cache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, findings });
    return findings;
  } catch {
    // 读不到就不拦：扫描是加固，不该让一个读不出来的技能加载失败。
    return [];
  }
}

/**
 * 会话加载时的判定：内置技能（trusted）不扫 —— 那是我们自己写的，
 * 安全研究类技能里本来就写着这些措辞；其余被拦下的不加载。
 */
export function skillBlocked(path: string, trusted: ReadonlySet<string> | undefined): boolean {
  if (trusted?.has(path)) return false;
  return hasBlock(scanSkillFile(path));
}
