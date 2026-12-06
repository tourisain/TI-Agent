// 跑历史评测任务：每个任务在 base 工作树上让 Agent 做一遍，再用这次提交自带的测试判过没过。
//
// 用法：node scripts/eval-history-run.ts [--tasks eval/history/tasks.json] [--out eval/history/results.json] [--dry-run]
// 需要环境变量：TI_AGENT_EXE（TI Agent.exe 路径）、TI_AGENT_BASE_URL、TI_AGENT_API_KEY（可选 TI_AGENT_MODEL）。
// --dry-run 不跑 Agent：只看 base 上判据是不是真的没过（任务还没被解决时的样子）。
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, withWorktree, type HistoryTask } from '../src/main/agent/eval/history.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1]! : fallback;
};
const tasksPath = flag('--tasks', join(root, 'eval', 'history', 'tasks.json'));
const outPath = flag('--out', join(root, 'eval', 'history', 'results.json'));
const dryRun = args.includes('--dry-run');

const exe = process.env.TI_AGENT_EXE;
if (!dryRun && !exe) {
  console.error('缺 TI_AGENT_EXE（TI Agent.exe 的路径）；只想看判据在 base 上的样子就加 --dry-run');
  process.exit(2);
}
if (!dryRun && (!process.env.TI_AGENT_BASE_URL || !process.env.TI_AGENT_API_KEY)) {
  console.error('缺 TI_AGENT_BASE_URL / TI_AGENT_API_KEY：Agent 没有模型服务可跑');
  process.exit(2);
}

const tasks = JSON.parse(readFileSync(tasksPath, 'utf8')) as HistoryTask[];
const results = [];
for (const task of tasks) {
  const started = Date.now();
  const outcome = withWorktree(root, task.base, (dir) => {
    // 走环境变量给模型配置：命令行上的 --base-url <地址> 会被 Chromium 当成要打开的网页。
    const agent = dryRun
      ? null
      : spawnSync(exe!, ['--headless', '--cwd', dir, '--json', '--timeout', '900', task.task], {
          cwd: dir,
          env: process.env,
          encoding: 'utf8',
          timeout: 960_000,
          windowsHide: true,
        });
    const verifyCode = judge(dir, task);
    return { agent, verifyCode };
  });
  let agentOk = false;
  let agentError = '';
  if (outcome.agent) {
    const line = (outcome.agent.stdout ?? '')
      .split('\n')
      .map((item) => item.trim())
      .filter((item) => item.startsWith('{'))
      .at(-1);
    try {
      const parsed = JSON.parse(line ?? '{}') as { ok?: boolean; error?: string };
      agentOk = parsed.ok === true;
      agentError = parsed.error ?? '';
    } catch {
      agentError = (outcome.agent.stderr ?? '').trim().slice(-300) || 'Agent 没有给出可解析的结果';
    }
  }
  const passed = !dryRun && agentOk && outcome.verifyCode === 0;
  results.push({
    id: task.id,
    commit: task.commit,
    task: task.task,
    agentOk,
    ...(agentError ? { agentError } : {}),
    verifyCode: outcome.verifyCode,
    passed,
    durationMs: Date.now() - started,
  });
  const verdict = dryRun
    ? outcome.verifyCode === 0
      ? '判据在 base 上就过了（任务无效）'
      : '判据在 base 上没过（任务有效）'
    : passed
      ? '通过'
      : `未通过（Agent ${agentOk ? '跑完' : '失败'}，判据退出码 ${outcome.verifyCode}）`;
  console.log(
    `${task.id}  ${verdict}  ${Math.round((Date.now() - started) / 1000)}s\n      ${task.task.split('\n')[0]}`,
  );
}

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(results, null, 2)}\n`, 'utf8');
const passedCount = results.filter((item) => item.passed).length;
console.log(
  dryRun
    ? `\n${results.length} 个任务已核对 → ${outPath}`
    : `\n${passedCount}/${results.length} 通过 → ${outPath}`,
);
