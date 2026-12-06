// 从提交历史生成评测任务：只留「base 上跑不过、提交后跑得过」的（判据不可靠的一律丢弃）。
// 用法：node scripts/eval-history.ts [--limit 8] [--out eval/history/tasks.json]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { candidateCommits, taskOf, verifyTask } from '../src/main/agent/eval/history.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1]! : fallback;
};
const limit = Number(flag('--limit', '8')) || 8;
const out = flag('--out', join(root, 'eval', 'history', 'tasks.json'));

// 判据：这次提交碰过的测试文件，用仓库自己的 vitest 跑。
const verifyFor = (tests: string[]) => ({
  command: 'node',
  args: ['node_modules/vitest/vitest.mjs', 'run', ...tests],
});

const tasks = [];
for (const entry of candidateCommits(root, limit)) {
  const task = taskOf(root, entry, verifyFor);
  if (!task) continue;
  const result = verifyTask(root, task);
  const verdict = result.valid ? '有效' : '丢弃';
  const detail = result.reason ?? `base 退出码 ${result.before} → 提交后 ${result.after}`;
  console.log(`${verdict}  ${task.id}  ${entry.subject}\n      ${detail}`);
  if (result.valid) tasks.push(task);
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(tasks, null, 2)}\n`, 'utf8');
console.log(`\n${tasks.length} 个有效任务 → ${out}`);
