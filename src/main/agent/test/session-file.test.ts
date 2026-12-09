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

  it('尾部是合法 JSON 但少了结尾换行：算完整的一条，不丢', () => {
    // 两段式追加（先写 JSON、再写换行）被打断时就是这个形态。
    const file = join(dir, 'tail.jsonl');
    writeFileSync(file, '{"id":"a","text":"1"}\n{"id":"b","text":"2"}');
    const status = inspectSessionFile(file);
    expect(status.truncated).toBe(false);
    expect(status.malformed).toBe(0);
  });

  it('长会话只看尾部：末尾半截照样认得出来', () => {
    const file = join(dir, 'big.jsonl');
    // 超过尾部窗口（64 KB）：这时整份读就太贵了。
    const many = line({ type: 'message', id: 'x', text: 'y'.repeat(200) }).repeat(500);
    writeFileSync(file, many + '{"type":"mess');
    const status = inspectSessionFile(file);
    expect(status.truncated).toBe(true);
    expect(status.malformed).toBe(1);
    // 修完：前面的消息一条不少，半截没了。
    expect(repairSessionFile(file).truncated).toBe(false);
    const fixed = readFileSync(file, 'utf8');
    expect(fixed.length).toBe(many.length);
    expect(fixed.endsWith('\n')).toBe(true);
  });

  it('长会话没坏时不动它', () => {
    const file = join(dir, 'big-ok.jsonl');
    const many = line({ type: 'message', id: 'x', text: 'y'.repeat(200) }).repeat(500);
    writeFileSync(file, many);
    expect(inspectSessionFile(file)).toMatchObject({ truncated: false, malformed: 0 });
    expect(repairSessionFile(file).truncated).toBe(false);
    expect(readFileSync(file, 'utf8')).toBe(many);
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
