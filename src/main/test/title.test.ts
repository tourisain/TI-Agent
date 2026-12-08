// 标题规范：去记号、压成一行、按字截断，空内容落到兜底。
import { describe, expect, it } from 'vitest';
import { taskTitle } from '../../shared/title';

describe('taskTitle', () => {
  it('去掉开头的斜杠命令与 markdown 记号', () => {
    expect(taskTitle('/skill:docx 帮我把这份文档转成 PDF')).toBe('帮我把这份文档转成 PDF');
    expect(taskTitle('## 标题\n**粗体** 内容')).toBe('标题 粗体 内容');
  });

  it('代码块不占标题', () => {
    expect(taskTitle('看这段\n```js\nconst a = 1;\n```\n为什么报错')).toBe('看这段 为什么报错');
  });

  it('压成一行并去掉首尾空白', () => {
    expect(taskTitle('  第一行\n\n第二行  ')).toBe('第一行 第二行');
  });

  it('过长时按字截断并加省略号，不留尾巴标点', () => {
    const long = '一'.repeat(60);
    const title = taskTitle(long);
    expect([...title]).toHaveLength(41);
    expect(title.endsWith('…')).toBe(true);
    expect(taskTitle('一'.repeat(38) + '，二')).toBe('一'.repeat(38) + '，二');
  });

  it('空内容落到兜底', () => {
    expect(taskTitle('   ')).toBe('新对话');
    expect(taskTitle('```\ncode\n```', '图片请求')).toBe('图片请求');
  });
});
