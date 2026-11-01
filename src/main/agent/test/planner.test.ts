// 规划器：从子代理的回复里读出结构化计划，以及交给规划器的任务说明。
import { describe, expect, it } from 'vitest';

import { parsePlannedPlan, plannerQuestion } from '../planner';

describe('规划器的输出解析', () => {
  it('读得出结构化计划', () => {
    const plan = parsePlannedPlan(
      '{"goal":"把登录改好","constraints":["不改数据库"],"steps":[{"text":"读实现","status":"doing"}],"notes":[]}',
    );
    expect(plan?.goal).toBe('把登录改好');
    expect(plan?.constraints).toEqual(['不改数据库']);
    expect(plan?.steps).toEqual([{ text: '读实现', status: 'doing' }]);
  });

  it('带 ```json 围栏也读得出', () => {
    const plan = parsePlannedPlan(
      '好的，这是计划：\n```json\n{"goal":"改好","steps":[{"text":"一步","status":"todo"}]}\n```\n就这些。',
    );
    expect(plan?.goal).toBe('改好');
  });

  it('不是 JSON 就读不出（不硬凑一个假计划）', () => {
    expect(parsePlannedPlan('我觉得应该先看看代码。')).toBeUndefined();
    expect(parsePlannedPlan('{"goal":""}')).toBeUndefined();
  });
});

describe('交给规划器的任务说明', () => {
  it('首次规划：目标与约束', () => {
    const question = plannerQuestion({ goal: '把登录改好', constraints: ['不改数据库'] });
    expect(question).toContain('目标：把登录改好');
    expect(question).toContain('不改数据库');
    expect(question).not.toContain('上一轮失败');
  });

  it('失败后回溯：带上失败信息并要求分清是计划错了还是执行错了', () => {
    const question = plannerQuestion({
      goal: '把登录改好',
      previousPlan: '1. 读实现 2. 改表单',
      failure: '第 2 步类型报错：字段名写错了',
    });
    expect(question).toContain('上一版计划');
    expect(question).toContain('类型报错');
    expect(question).toContain('是计划错了还是执行错了');
  });

  it('执行中重规划：带上已经做完的部分', () => {
    const question = plannerQuestion({ goal: '做完', done: '第 1 步已完成' });
    expect(question).toContain('已经做完的');
    expect(question).toContain('第 1 步已完成');
  });
});
