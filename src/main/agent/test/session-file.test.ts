// 会话文件守卫：尾部半截的判定与修复（断电或被杀留下的半行会让内核静默丢掉最后一条）。
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inspectSessionFile, repairSessionFile } from '../session-file';

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ti-session-file-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const line = (value: unknown) => `${JSON.stringify(value)}\n`;

describe('inspectSessionFile', () => {
  it('文件不存在时按可读处理', () => {
    expect(inspectSessionFile(join(dir, 'nope.jsonl'))).toMatchObject({
      readable: true,
      truncated: false,
    });
  });

  it('完整文件没有坏行', () => {
    const file = join(dir, 'a.jsonl');
    writeFileSync(file, line({ type: 'message', id: '1' }) + line({ type: 'message', id: '2' }));
    expect(inspectSessionFile(file)).toMatchObject({
      readable: true,
      truncated: false,
      malformed: 0,
    });
  });

  it('尾部半截算坏行，并判定为截断', () => {
    const file = join(dir, 'b.jsonl');
    writeFileSync(file, line({ type: 'message', id: '1' }) + '{"type":"mess');
    const status = inspectSessionFile(file);
    expect(status.truncated).toBe(true);
    expect(status.malformed).toBe(1);
    expect(status.readable).toBe(true);
    expect(status.note).toContain('损坏');
  });
});

describe('repairSessionFile', () => {
  it('修掉尾部半截，保留前面的消息，并留一份备份', () => {
    const file = join(dir, 'c.jsonl');
    writeFileSync(file, line({ type: 'message', id: '1' }) + '{"type":"mess');
    const status = repairSessionFile(file);
    expect(status.truncated).toBe(false);
    const fixed = readFileSync(file, 'utf8');
    expect(fixed).toBe(line({ type: 'message', id: '1' }));
    expect(fixed.endsWith('\n')).toBe(true);
    expect(existsSync(`${file}.bak`)).toBe(true);
    // 备份里保留着原来的半截，坏了也能找回来。
    expect(readFileSync(`${file}.bak`, 'utf8')).toContain('{"type":"mess');
  });

  it('中间坏行：从坏行截断，后面的消息不保留', () => {
    const file = join(dir, 'd.jsonl');
    writeFileSync(
      file,
      line({ type: 'message', id: '1' }) + '坏行\n' + line({ type: 'message', id: '3' }),
    );
    repairSessionFile(file);
    expect(readFileSync(file, 'utf8')).toBe(line({ type: 'message', id: '1' }));
  });

  it('完整文件不改也不备份', () => {
    const file = join(dir, 'e.jsonl');
    const original = line({ type: 'message', id: '1' });
    writeFileSync(file, original);
    expect(repairSessionFile(file).truncated).toBe(false);
    expect(readFileSync(file, 'utf8')).toBe(original);
    expect(existsSync(`${file}.bak`)).toBe(false);
  });
});
