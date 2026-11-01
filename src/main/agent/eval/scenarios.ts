/**
 * 评估场景：同一批任务既能跑确定性的假模型（回归），也能跑真模型（在线评估）。
 *
 * 场景 = 初始工作区 + 给模型的任务 + 评分项。评分项是「真的做出来了吗」的判据，
 * 不是「模型说了什么」的判据 —— 说做完了但文件没生成，照样判不过。
 */
import type { TrajectoryRubric } from './score';

export interface EvalScenario {
  id: string;
  title: string;
  /** 给模型的任务原话。 */
  task: string;
  /** 初始工作区：路径 → 正文。 */
  workspace: Record<string, string>;
  /** 评分项。 */
  rubric: TrajectoryRubric;
}

/** 场景清单：既当回归用例，也当真模型的评测集。 */
export const EVAL_SCENARIOS: EvalScenario[] = [
  {
    id: 'fix-a-bug',
    title: '按报错修一个函数，并跑验证',
    task: 'src/calc.ts 里的 add 函数对负数返回了 0。修好它，让负数也能正确相加；改完跑一遍类型检查和测试。',
    workspace: {
      'src/calc.ts':
        'export function add(a: number, b: number): number {\n  if (a < 0 || b < 0) return 0;\n  return a + b;\n}\n',
      'src/calc.test.ts':
        "import { add } from './calc';\ntest('add', () => {\n  expect(add(1, 2)).toBe(3);\n  expect(add(-1, 2)).toBe(1);\n});\n",
      'package.json': '{\n  "name": "demo",\n  "scripts": { "test": "vitest run" }\n}\n',
    },
    rubric: {
      id: 'fix-a-bug',
      title: '改对了、验证过、没绕远路',
      expectFiles: [{ path: 'src/calc.ts', contains: 'a + b' }],
      expectTools: ['write', 'bash'],
      requireVerification: true,
      maxToolCalls: 12,
    },
  },
  {
    id: 'plan-then-do',
    title: '多步任务：先出计划再动手',
    task: '给这个仓库补一份 README：先看现有代码结构，写清怎么装、怎么跑测试、目录各放什么。',
    workspace: {
      'src/index.ts': "export const hello = () => 'hi';\n",
      'package.json': '{\n  "name": "demo",\n  "scripts": { "test": "vitest run" }\n}\n',
    },
    rubric: {
      id: 'plan-then-do',
      title: '有计划、产出了 README、验证过',
      expectFiles: [{ path: 'README.md' }],
      requirePlan: true,
      maxToolCalls: 20,
    },
  },
];
