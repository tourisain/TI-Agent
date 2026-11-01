/**
 * 人工反馈入口：把「这次跑得好不好」记进评估台账。
 *
 * 自动分看的是「做出来没有」，人看的是「做得对不对、好不好用」—— 两者都要，
 * 差值就是模型学不到的那部分。
 *
 * 用法：
 *   node scripts/agent-eval-feedback.ts <场景 id> <0-1 的分> [备注]
 * 例：
 *   node scripts/agent-eval-feedback.ts fix-a-bug 0.2 "改法绕远了，多花了两轮"
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appendEvalEntry, readEvalLedger } from '../src/main/agent/eval/score.ts';

/** 台账目录：与应用数据分开，专门放评估记录。 */
const ledgerRoot = process.env.TI_AGENT_EVAL_LEDGER ?? join(homedir(), '.ti-agent-eval');

const [scenario, rawScore, ...note] = process.argv.slice(2);

if (!scenario || rawScore === undefined) {
  console.error('用法：node scripts/agent-eval-feedback.ts <场景 id> <0-1 的分> [备注]');
  const listed = [...new Set(readEvalLedger(ledgerRoot).map((entry) => entry.scenario))];
  if (listed.length) console.error(`台账里的场景：\n  ${listed.join('\n  ')}`);
  process.exit(2);
}

const score = Number(rawScore);
if (!Number.isFinite(score) || score < 0 || score > 1) {
  console.error('分要写成 0 到 1 之间的数字。');
  process.exit(2);
}

appendEvalEntry(ledgerRoot, {
  ts: new Date().toISOString(),
  scenario,
  mode: 'feedback',
  version: process.env.TI_AGENT_EVAL_VERSION ?? 'dev',
  score,
  passed: score >= 0.5,
  note: note.length ? note.join(' ') : undefined,
});
console.log(`已记下：${scenario} 人工评分 ${score}${note.length ? `（${note.join(' ')}）` : ''}`);
