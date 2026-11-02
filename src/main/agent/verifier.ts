/**
 * 验证器：跑一遍项目自带的检查（测试 / 类型检查），给「执行-验证-迭代」回路用。
 *
 * 命令从项目自己的配置里认：认不出就不做这个回路 —— 用户的项目可能压根没有测试，
 * 瞎跑命令既慢又可能做坏事。
 *
 * 认得出多条就并行跑（CI 矩阵的思路）：总耗时是最慢的那条，不是几条加起来。
 * 失败时只把「像错误的那几行」喂回模型 —— 整段日志塞进上下文既贵又淹掉重点。
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { locateBash } from '../terminal';
import { auditWrite } from './audit';
import type { SandboxTier } from '../../shared/permissions';

/** 一条命令的验证结果。 */
export interface VerifyStep {
  /** 实际跑的验证命令。 */
  command: string;
  /** 退出码。 */
  code: number;
  /** 是否通过。 */
  passed: boolean;
  /** 输出（只留尾部，长的在前面）。 */
  output: string;
  /**
   * 是否阻塞：阻塞的检查没过就回头让模型改。
   *
   * lint 是非阻塞的 —— 它常常又慢又吵，回头改到它过为止会耗掉整轮预算；
   * 跑一遍是为了让结果为真（而不是「没跑就说过了」），报告给用户即可。
   */
  blocking: boolean;
}

export interface VerifyResult {
  /** 跑了哪些命令（按认出来的顺序）。 */
  steps: VerifyStep[];
  /** 全部通过才算通过。 */
  passed: boolean;
  /** 喂回模型的失败摘要：只含没过的那几条。 */
  summary: string;
}

/** 输出上限：整段塞进上下文会挤爆对话，失败信息通常在尾部。 */
const MAX_OUTPUT = 8000;

/** 喂回模型的失败摘要上限：够定位问题就行，不必把整份日志搬进上下文。 */
const MAX_SUMMARY = 2000;

/** 迭代上限：验证-修正-再验最多两轮，别在同一个错上死磕。 */
export const VERIFY_MAX_ROUNDS = 2;

/**
 * 只读工具：调过它们说明这一轮没碰工作区。
 *
 * 不在表里的一律当"可能改过"（bash、MCP 与扩展提供的工具、写入类工具）：
 * 宁可多验一轮，也不能漏掉一次真的改动。
 */
const READ_ONLY_TOOLS = new Set([
  'read',
  'grep',
  'find',
  'ls',
  'search_code',
  'web_fetch',
  'web_search',
  'recall_history',
  'screen_capture',
]);

/**
 * 这一轮要不要验：没调过会写文件的工具就不验。
 *
 * 界面上的说明是「一轮改完代码后自动跑一遍」——纯问答轮也跑一遍既慢，
 * 又会把项目原本就红着的测试算到这一轮头上，让模型去改它没碰过的代码。
 */
export function needsVerification(toolNames: Iterable<string>): boolean {
  for (const name of toolNames) if (!READ_ONLY_TOOLS.has(name)) return true;
  return false;
}

/**
 * 认项目的验证命令（可多条）。
 *
 * Node 项目看 package.json 的脚本：测试与类型检查最值钱。
 * Python 看 pytest，Go 看 go test，Rust 看 cargo test。
 */
export function detectVerifyCommands(cwd: string): string[] {
  const pkgFile = join(cwd, 'package.json');
  if (existsSync(pkgFile)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as { scripts?: Record<string, string> };
      const scripts = pkg.scripts ?? {};
      const manager = packageManagerOf(cwd);
      const commands: string[] = [];
      for (const name of ['test', 'typecheck', 'check']) {
        if (!scripts[name]) continue;
        commands.push(name === 'test' ? `${manager} test` : `${manager} run ${name}`);
      }
      if (commands.length) return commands;
    } catch {
      // package.json 坏了：当作没有验证器。
    }
  }
  if (existsSync(join(cwd, 'pyproject.toml')) || existsSync(join(cwd, 'pytest.ini')))
    return ['python -m pytest -q'];
  if (existsSync(join(cwd, 'go.mod'))) return ['go test ./...'];
  if (existsSync(join(cwd, 'Cargo.toml'))) return ['cargo test'];
  return [];
}

/** 项目的包管理器：看锁文件。 */
function packageManagerOf(cwd: string): string {
  if (existsSync(join(cwd, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(cwd, 'yarn.lock'))) return 'yarn';
  return 'npm';
}

/**
 * 项目的 lint 命令（单独一条，非阻塞）。
 *
 * 以前评分器把「跑过 lint」也算成「验证过」，而验证器自己从不跑 lint ——
 * 台账显示「验证过」时，lint 其实从没执行过。跑一遍（不阻塞）让结果为真。
 */
export function detectLintCommand(cwd: string): string | null {
  const pkgFile = join(cwd, 'package.json');
  if (!existsSync(pkgFile)) return null;
  try {
    const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as { scripts?: Record<string, string> };
    if (!pkg.scripts?.lint) return null;
    return `${packageManagerOf(cwd)} run lint`;
  } catch {
    return null;
  }
}

/** 认一条验证命令（只要第一条）：给只想知道「这个项目能不能验」的地方用。 */
export function detectVerifyCommand(cwd: string): string | null {
  return detectVerifyCommands(cwd)[0] ?? null;
}

/** 像错误的那几行：错误、失败、断言、类型报错。 */
const ERROR_LINE =
  /(?:^|\s)(?:error|Error|ERROR|FAIL|FAILED|failed|✕|×|panic:|Traceback|AssertionError|expected\s)/;

/**
 * 从输出里挑出值得给模型看的部分：错误行及其上下文。
 * 挑不出来就退回尾部（总比没有强）。
 */
export function summarizeFailure(output: string): string {
  const lines = output.split(/\r?\n/);
  const picked: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!ERROR_LINE.test(lines[index]!)) continue;
    for (
      let around = Math.max(0, index - 1);
      around <= Math.min(lines.length - 1, index + 1);
      around += 1
    )
      if (!picked.includes(lines[around]!)) picked.push(lines[around]!);
    if (picked.length >= 40) break;
  }
  const text = (picked.length ? picked : lines.slice(-20)).join('\n').trim();
  return text.slice(-MAX_SUMMARY);
}

/** 跑一条命令：超时按失败算（没跑完当然不算通过）。 */
function runCommand(
  shell: string,
  cwd: string,
  command: string,
  timeoutMs: number,
  sessionId: string | null,
  blocking: boolean,
): Promise<VerifyStep> {
  return new Promise((resolve) => {
    const started = Date.now();
    execFile(
      shell,
      ['-lc', command],
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const code =
          error && typeof (error as { code?: unknown }).code === 'number'
            ? (error as { code: number }).code
            : error
              ? 1
              : 0;
        const output = `${stdout ?? ''}\n${stderr ?? ''}`.trim().slice(-MAX_OUTPUT);
        // 验证也是执行：记一条审计，用户在执行记录里看得见「自动验过一遍」。
        auditWrite({
          sessionId,
          tool: 'verify',
          target: command,
          allowed: true,
          exitCode: code,
          durationMs: Date.now() - started,
        });
        resolve({ command, code, passed: code === 0, output, blocking });
      },
    );
  });
}

/**
 * 跑一遍验证：命令并行执行，全过才算通过；认不出命令就不做这个回路。
 *
 * 验证回路自己也要守规矩：
 * - 只读档直接不做 —— 测试与类型检查都会写缓存、覆盖率与快照，
 *   用户选了只读，这条回路不该从后门写文件。
 * - 执行本身记一条审计，用户在执行记录里看得见「自动验过一遍」。
 *
 * 已知没做到：命令本身是 `npm test` 这类包装，真正的脚本体在 package.json 里，
 * 路径判定看不见它 —— 所以工作区档下脚本仍可能写到项目外。
 * 真正兜底的是内核沙箱（低完整性 / Seatbelt），那条路要另接。
 */
export async function runVerifier(
  cwd: string,
  timeoutMs = 180_000,
  options: { tier?: SandboxTier; sessionId?: string | null } = {},
): Promise<VerifyResult | null> {
  const tier = options.tier ?? 'workspace';
  if (tier === 'read-only') return null;
  const commands = detectVerifyCommands(cwd);
  if (!commands.length) return null;
  let shell: string;
  try {
    shell = process.platform === 'darwin' ? '/bin/bash' : locateBash();
  } catch {
    // 没有 bash 就跑不了验证：不做这个回路，别把整轮对话带崩。
    return null;
  }
  const sessionId = options.sessionId ?? null;
  // lint 单独一条、非阻塞：跑一遍让「验证过」为真，但不让模型为了 lint 反复改。
  const lint = detectLintCommand(cwd);
  const steps = await Promise.all([
    ...commands.map((command) => runCommand(shell, cwd, command, timeoutMs, sessionId, true)),
    ...(lint ? [runCommand(shell, cwd, lint, timeoutMs, sessionId, false)] : []),
  ]);
  const failed = steps.filter((step) => step.blocking && !step.passed);
  return {
    steps,
    passed: failed.length === 0,
    summary: failed
      .map(
        (step) =>
          `命令 ${step.command} 失败（退出码 ${step.code}）：\n${summarizeFailure(step.output)}`,
      )
      .join('\n\n'),
  };
}
