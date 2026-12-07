// 界面元素列举：格式化是纯函数；真跑脚本的用例只要求「不崩、给得出话」。
import { describe, expect, it } from 'vitest';
import { createScreenElementsTool, formatElements } from '../screen-elements';

describe('界面元素列举', () => {
  it('没有前台窗口时如实说明', () => {
    expect(formatElements({ ok: false, error: 'no-foreground-window' })).toContain('没有前台窗口');
  });

  it('元素列表排成「类型 + 名字 + 坐标」', () => {
    const text = formatElements({
      ok: true,
      window: '记事本',
      elements: [{ name: '确定', type: 'Button', x: 10, y: 20, w: 80, h: 30 }],
    });
    expect(text).toContain('窗口「记事本」');
    expect(text).toContain('[Button] 确定 (10,20) 80x30');
  });

  it('超出上限就说还剩多少没列', () => {
    const elements = Array.from({ length: 5 }, (_, index) => ({
      name: `b${index}`,
      type: 'Button',
    }));
    expect(formatElements({ ok: true, window: 'w', elements }, 2)).toContain('还有 3 个没列');
  });

  it('真跑一次：给得出话，不崩', async () => {
    const tool = createScreenElementsTool();
    const result = await tool.execute('c1', {}, undefined, undefined, {} as never);
    const text = (result.content[0] as { text: string }).text;
    expect(typeof text).toBe('string');
    expect(text.length).toBeGreaterThan(0);
    console.log('screen_elements 实际输出：', text.slice(0, 500));
  }, 60000);
});
