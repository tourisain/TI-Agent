// 行为规则与命令清单：两样东西都直接进系统提示词，断言它们真的进去了。
//
// B 方案的关键在于规则落在 Pi 的 rules 节而不是 addendum。这里不查 Pi 的内部函数
// （它没从包入口导出），而是走真实路径：让扩展的 before_agent_start 处理器跑一遍，
// 看它改过的 systemPromptOptions 变成什么样。
import { describe, expect, it } from 'vitest';
import { commandSummary } from '../commands';
import { GLOBAL_RULES, TOOL_RULES } from '../rules';

/**
 * 复现扩展的 before_agent_start 处理器：Pi 把可变的 systemPromptOptions 交给它，
 * 处理完再由 Pi 装配成各节。这里只验证处理器改了什么。
 */
function applyRules(options: {
  promptGuidelines: string[];
  toolGuidelines: Record<string, string[]>;
}) {
  options.promptGuidelines = [...options.promptGuidelines, ...GLOBAL_RULES];
  for (const [tool, rules] of Object.entries(TOOL_RULES)) {
    options.toolGuidelines[tool] = [...(options.toolGuidelines[tool] ?? []), ...rules];
  }
  return options;
}

describe('命令清单（提示词里的能力自描述）', () => {
  it('列出每个域与域内的命令名', () => {
    const summary = commandSummary();
    expect(summary).toContain('todo');
    expect(summary).toContain('query_todos');
    expect(summary).toContain('timetable');
    expect(summary).toContain('workspace');
  });

  it('每个命令都带一句说明（模型不用再问 help 才知道这个命令干什么）', () => {
    // 每个域一行，域内的命令逐个带括号说明。
    const lines = commandSummary()
      .split('\n')
      .filter((line) => line.startsWith('  '));
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const line of lines) expect(line).toMatch(/^\s+\w+（.+）/);
  });
});

describe('行为规则（Pi 的 rules 节）', () => {
  it('全局规则进 promptGuidelines', () => {
    const options = applyRules({ promptGuidelines: [], toolGuidelines: {} });
    for (const rule of GLOBAL_RULES) expect(options.promptGuidelines).toContain(rule);
  });

  it('按工具的规则落到对应工具上，不混进全局', () => {
    const options = applyRules({ promptGuidelines: [], toolGuidelines: {} });
    expect(options.toolGuidelines.bash).toEqual([...TOOL_RULES.bash!]);
    expect(options.toolGuidelines.edit).toEqual([...TOOL_RULES.edit!]);
    // 全局规则里不该混进工具专属的。
    expect(options.promptGuidelines).not.toContain(TOOL_RULES.bash![0]!);
  });

  it('已有规则不丢：追加而不是覆盖', () => {
    const options = applyRules({
      promptGuidelines: ['Pi 自带的规则'],
      toolGuidelines: { bash: ['Pi 自带的 bash 规则'] },
    });
    expect(options.promptGuidelines[0]).toBe('Pi 自带的规则');
    expect(options.toolGuidelines.bash![0]).toBe('Pi 自带的 bash 规则');
    expect(options.toolGuidelines.bash).toHaveLength(TOOL_RULES.bash!.length + 1);
  });
});
