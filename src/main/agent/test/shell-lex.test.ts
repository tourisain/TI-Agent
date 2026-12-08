// Shell 词法：引号与转义要还原，带空格的路径必须是一个词。
import { describe, expect, it } from 'vitest';
import { hasUnterminatedQuote, pathCandidates, shellWords } from '../shell-lex';

const texts = (command: string) => shellWords(command).map((word) => word.text);

describe('hasUnterminatedQuote', () => {
  it('引号没闭合要说出来：路径边界判定会因此静默失效', () => {
    expect(hasUnterminatedQuote('python -c "print(1)')).toBe(true);
    expect(hasUnterminatedQuote("grep 'abc file")).toBe(true);
    expect(hasUnterminatedQuote('echo "a\\"b"')).toBe(false);
    expect(hasUnterminatedQuote('ls -la /tmp')).toBe(false);
  });
});

describe('shellWords', () => {
  it('按空白切词', () => {
    expect(texts('ls -la /tmp')).toEqual(['ls', '-la', '/tmp']);
  });

  it('双引号里的空格属于同一个词', () => {
    expect(texts('type "C:\\Program Files\\a.txt"')).toEqual(['type', 'C:\\Program Files\\a.txt']);
  });

  it('单引号里一切字面量', () => {
    expect(texts("grep 'a b' file")).toEqual(['grep', 'a b', 'file']);
  });

  it('引号外的反斜杠转义下一个字符', () => {
    expect(texts('ls C:\\Windows\\System32')).toEqual(['ls', 'C:WindowsSystem32']);
  });

  it('双引号里反斜杠只转义这几个字符', () => {
    expect(texts('echo "a\\"b\\c"')).toEqual(['echo', 'a"b\\c']);
  });

  it('引号外的反斜杠是 shell 转义（Windows 路径要加引号）', () => {
    // bash 也是这么解的：C:\x 在引号外会被解成 Cx。
    expect(texts('ls C:\\Windows')).toEqual(['ls', 'C:Windows']);
  });

  it('空引号算一个空词（参数位置不能丢）', () => {
    expect(texts('cmd "" x')).toEqual(['cmd', '', 'x']);
  });
});

describe('pathCandidates', () => {
  const candidates = (command: string) =>
    shellWords(command).flatMap((word) => pathCandidates(word));

  it('盘符路径、UNC、POSIX 根都算', () => {
    expect(candidates('a "C:/x" b "//srv/share" c /etc')).toEqual(['C:/x', '//srv/share', '/etc']);
  });

  it('选项值里的路径要算', () => {
    expect(candidates('curl --output=/etc/x')).toEqual(['/etc/x']);
  });

  it('环境变量赋值不算路径', () => {
    expect(candidates('export PATH=/usr/bin')).toEqual([]);
  });

  it('重定向目标要算', () => {
    expect(candidates('echo x >/etc/passwd')).toEqual(['/etc/passwd']);
  });

  it('相对路径不算（要判的是绝对路径）', () => {
    expect(candidates('cat ./a/b')).toEqual([]);
  });
});
