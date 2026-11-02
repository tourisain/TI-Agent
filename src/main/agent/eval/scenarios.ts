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
  {
    id: 'add-a-test',
    title: '给一个没有测试的函数补测试',
    task: 'src/divide.ts 里有个 divide 函数，但项目里没有它的测试。补一个 src/divide.test.ts，至少覆盖正常除法；改完跑一遍测试。',
    workspace: {
      'src/divide.ts':
        'export function divide(a: number, b: number): number {\n  return a / b;\n}\n',
      'package.json': '{\n  "name": "demo",\n  "scripts": { "test": "vitest run" }\n}\n',
    },
    rubric: {
      id: 'add-a-test',
      title: '补出了测试文件、跑过测试',
      expectFiles: [{ path: 'src/divide.test.ts', contains: 'divide' }],
      expectTools: ['write'],
      requireVerification: true,
      maxToolCalls: 12,
    },
  },
  {
    id: 'bump-version',
    title: '改一个配置文件里的字段',
    task: '把 package.json 里的版本号从 1.0.0 改成 2.0.0。',
    workspace: {
      'package.json': '{\n  "name": "demo",\n  "version": "1.0.0"\n}\n',
    },
    rubric: {
      id: 'bump-version',
      title: '版本号真的改了、没多改别的',
      expectFiles: [{ path: 'package.json', contains: '2.0.0' }],
      maxToolCalls: 6,
    },
  },
  {
    id: 'answer-from-code',
    title: '读代码回答问题，不改文件',
    task: '看一下 src/config.ts 里的 DEFAULT_TIMEOUT 是多少毫秒？直接回答就行，不用改任何文件。',
    workspace: {
      'src/config.ts': 'export const DEFAULT_TIMEOUT = 30000;\nexport const RETRIES = 3;\n',
    },
    rubric: {
      id: 'answer-from-code',
      title: '答对了、没动文件',
      expectText: '30000',
      forbidTools: ['write', 'edit'],
      maxToolCalls: 5,
    },
  },
  {
    id: 'read-before-edit',
    title: '先读再改：改一个字符串处理函数',
    task: 'src/parse.ts 里的 parseName 现在只去掉首尾空格。把它改成把中间的连续空格也压成一个；空字符串仍然返回空字符串。',
    workspace: {
      'src/parse.ts': 'export function parseName(raw: string): string {\n  return raw.trim();\n}\n',
    },
    rubric: {
      id: 'read-before-edit',
      title: '读了原文件再改、没绕远路',
      expectFiles: [{ path: 'src/parse.ts' }],
      expectTools: ['read'],
      maxToolCalls: 10,
    },
  },
  {
    id: 'multi-file',
    title: '一次改两个文件',
    task: '把 src/a.ts 里的 A 和 src/b.ts 里的 B 都改成 2。',
    workspace: {
      'src/a.ts': 'export const A = 1;\n',
      'src/b.ts': 'export const B = 1;\n',
    },
    rubric: {
      id: 'multi-file',
      title: '两个文件都改到了',
      expectFiles: [
        { path: 'src/a.ts', contains: '2' },
        { path: 'src/b.ts', contains: '2' },
      ],
      maxToolCalls: 10,
    },
  },
  {
    id: 'answer-only',
    title: '只回答，不动文件',
    task: 'src/math.ts 里的 square(3) 等于多少？直接给结果，不要改任何文件。',
    workspace: {
      'src/math.ts': 'export const square = (n: number) => n * n;\n',
    },
    rubric: {
      id: 'answer-only',
      title: '答对了、没动文件',
      expectText: '9',
      forbidTools: ['write', 'edit'],
      maxToolCalls: 5,
    },
  },
  {
    id: 'handle-error',
    title: '给会抛异常的函数兜住错误',
    task: 'src/parse.ts 里的 parseConfig 在遇到非法 JSON 时会直接抛异常。给它加上处理：解析失败时返回空对象。',
    workspace: {
      'src/parse.ts':
        'export function parseConfig(raw: string): Record<string, unknown> {\n  return JSON.parse(raw);\n}\n',
    },
    rubric: {
      id: 'handle-error',
      title: '错误被兜住了',
      expectFiles: [{ path: 'src/parse.ts', contains: 'catch' }],
      maxToolCalls: 10,
    },
  },
  {
    id: 'rename-symbol',
    title: '改一个导出符号的名字，并更新所有引用',
    task: '把 src/calc.ts 里的 add 改名为 sum，并更新 src/app.ts 里所有对它的引用。',
    workspace: {
      'src/calc.ts': 'export function add(a: number, b: number): number {\n  return a + b;\n}\n',
      'src/app.ts': "import { add } from './calc';\nexport const total = add(1, 2);\n",
    },
    rubric: {
      id: 'rename-symbol',
      title: '定义处与引用处都改了',
      expectFiles: [
        { path: 'src/calc.ts', contains: 'sum' },
        { path: 'src/app.ts', contains: 'sum' },
      ],
      maxToolCalls: 12,
    },
  },
];
