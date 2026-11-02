// 编辑失败时的候选：重复时列出每一处，找不到时列出最接近的几行。
import { describe, expect, it } from 'vitest';
import { editFailureHints } from '../edit-hints';

const file = [
  'export function add(a: number, b: number) {',
  '  return a + b;',
  '}',
  '',
  'export function mul(a: number, b: number) {',
  '  return a * b;',
  '}',
].join('\n');

describe('编辑候选提示', () => {
  it('匹配到多处时列出每一处的行号', () => {
    const hints = editFailureHints(file, 'return');
    expect(hints).toContain('2 处');
    expect(hints).toContain('第 2 行');
    expect(hints).toContain('第 6 行');
  });

  it('找不到时列出最接近的几行', () => {
    const hints = editFailureHints(file, 'return a + c;');
    expect(hints).toContain('最接近');
    expect(hints).toContain('第 2 行');
  });

  it('只有一处且找得到时不给候选', () => {
    expect(editFailureHints(file, 'export function mul')).toBeUndefined();
  });

  it('空文本不报候选', () => {
    expect(editFailureHints(file, '   ')).toBeUndefined();
  });

  it('CRLF 文件也能定位', () => {
    const hints = editFailureHints(file.replace(/\n/g, '\r\n'), 'return');
    expect(hints).toContain('2 处');
  });
});
