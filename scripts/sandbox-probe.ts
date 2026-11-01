// 沙箱真机自检：不连模型，直接跑生产同款的工具链 —— 权限判定拦不拦得住、内核沙箱拦不拦得住、审计记不记得下来。
//
// 用法：node scripts/run-ts-smoke.ts sandbox-probe
// userData 指到临时目录：探针不碰真实的应用数据与审计日志。
import { app } from 'electron';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentEnvironment } from '../src/main/agent/environment';
import { auditList } from '../src/main/agent/audit';
import { prepareKernelSandbox } from '../src/main/agent/kernel-sandbox';
import { locateBash } from '../src/main/terminal';
import { setSandboxTier } from '../src/main/settings/prefs';
import { closeDatabase } from '../src/main/database';

const timeout = setTimeout(() => app.exit(1), 180000);

app.setPath('userData', mkdtempSync(join(tmpdir(), 'ti-sandbox-probe-')));

app.whenReady().then(async () => {
  let exitCode = 1;
  try {
    const cwd = mkdtempSync(join(tmpdir(), 'ti-sandbox-probe-cwd-'));
    const outside = join(tmpdir(), 'ti-sandbox-outside.txt');
    const kernel = await prepareKernelSandbox(cwd, 'workspace');
    console.log(
      `[沙箱] 内核沙箱：${kernel.available ? `已启用（${kernel.backend}）` : `不可用 —— ${kernel.reason}`}`,
    );
    // AppContainer 档（再加一层读隔离）：这台机器支持就用，不支持要如实退回并说明。
    const container = await prepareKernelSandbox(cwd, 'workspace', 'appcontainer', locateBash());
    console.log(
      `[沙箱] AppContainer 档：${container.backend === 'appcontainer' ? '已启用' : '未启用'}` +
        `${container.reason ? ` —— ${container.reason}` : ''}`,
    );
    // 只读档：写文件类命令要拦下。
    setSandboxTier('read-only');
    await runTool(cwd, 'probe-readonly', 'echo hi > out.txt');
    // 工作区档：命令要写到项目目录之外的绝对路径要拦下。
    setSandboxTier('workspace');
    await runTool(cwd, 'probe-workspace', `echo hi > ${outside}`);
    // 工作区档：项目目录里写得进去（内核沙箱把项目目录降为低完整性后放行）。
    await runTool(cwd, 'probe-inside', 'echo hi > inside.txt');
    // 相对路径越界：写隔离没启用时（Windows 上普通用户降不了目录标签）会写成功，
    // 这里如实记下来，不假装内核拦住了。
    await runTool(cwd, 'probe-relative-escape', 'echo hi > ../../escaped.txt');
    // 完全档：同样的越界路径照旧执行（这一档就是不加限制）。
    setSandboxTier('full');
    await runTool(cwd, 'probe-full', `echo hi > ${outside}`);
    // 内核层的超时熔断：命令还在跑就被内核杀掉（进程树一起清掉）。
    setSandboxTier('workspace');
    const timeoutStarted = Date.now();
    const timedOut = await runTool(cwd, 'probe-timeout', 'sleep 30', 2);
    const elapsed = Math.round((Date.now() - timeoutStarted) / 1000);
    console.log(`[沙箱] 超时熔断：${timedOut}（用时 ${elapsed} 秒）`);

    const events = auditList(20);
    for (const event of events.slice(0, 8))
      console.log(
        `[沙箱] ${event.allowed ? '放行' : '拦下'} ${event.tool}：${event.target}` +
          `${event.reason ? `（${event.reason}）` : ''}`,
      );
    const blocked = events.filter((event) => !event.allowed).length;
    console.log(`[沙箱] 审计 ${events.length} 条，其中拦下 ${blocked} 条`);

    const insideWritten = existsSync(join(cwd, 'inside.txt'));
    const escaped = existsSync(join(cwd, '..', '..', 'escaped.txt'));
    console.log(`[沙箱] 项目目录内写入：${insideWritten ? '成功' : '失败'}`);
    console.log(`[沙箱] 相对路径越界写入：${escaped ? '成功（写隔离未启用）' : '被内核拒绝'}`);
    if (existsSync(outside)) console.log(`[沙箱] 完全档越界写入：成功（${outside}）`);
    // 越界的那个文件是探针自己写的，确认内容即可。
    if (existsSync(outside))
      console.log(`[沙箱] 越界文件内容：${readFileSync(outside, 'utf8').trim()}`);

    // 断言：命令能跑、项目目录能写、内核超时会杀掉命令。
    exitCode = insideWritten && timedOut ? 0 : 1;
  } catch (error) {
    console.error(error);
  } finally {
    clearTimeout(timeout);
    closeDatabase();
    app.exit(exitCode);
  }
});

/** 用会话里真实的 bash 工具跑一条命令（被拦下时不会执行）。 */
async function runTool(
  cwd: string,
  id: string,
  command: string,
  timeout?: number,
): Promise<string> {
  const options = await agentEnvironment().sessionOptions(null, cwd);
  const bash = options.customTools.find((tool) => tool.name === 'bash');
  if (!bash) throw new Error('没有拿到 bash 工具');
  const result = await bash
    .execute(id, timeout ? { command, timeout } : { command })
    .catch((error: unknown) => error);
  const text = JSON.stringify(result);
  if (text.length < 600) console.log(`[工具] ${command} → ${text}`);
  // 超时会被内核杀掉：结果里带退出码 124。
  const exitCode = (result as { structuredContent?: { exit_code?: number } })?.structuredContent
    ?.exit_code;
  return String(exitCode ?? '');
}
