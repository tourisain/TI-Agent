// 任务栏身份自愈：别人挂着同一个 AppUserModelID 的快捷方式要清掉，自己那份要留着。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_SHORTCUT_NAME, foreignShortcuts, purgeForeignShortcuts } from './shortcuts';

const AUMID = 'net.tiagent.desktop';

/** 假快捷方式：Electron 把 AUMID 以 UTF-16 写进属性库，按字节找得到。 */
function writeFakeLink(dir: string, name: string, aumid: string | null): void {
  const head = Buffer.from([0x4c, 0x00, 0x00, 0x00, 0x01, 0x14, 0x02, 0x00]);
  const body = aumid ? Buffer.from(aumid, 'utf16le') : Buffer.alloc(0);
  writeFileSync(join(dir, name), Buffer.concat([head, body]));
}

describe('任务栏身份', () => {
  it('别人挂着同一个身份的快捷方式被认出来，自己那份与别人的无关文件都留着', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tiAgent-lnk-'));
    try {
      writeFakeLink(dir, 'Electron.lnk', AUMID);
      writeFakeLink(dir, APP_SHORTCUT_NAME, AUMID);
      writeFakeLink(dir, 'Chrome.lnk', 'Chrome.5ELVE6BWJ6Z7ADYU7UAHCV5AGQ');

      const foreign = foreignShortcuts([dir], AUMID, APP_SHORTCUT_NAME);
      expect(foreign).toEqual([join(dir, 'Electron.lnk')]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('清理会把外人那份删掉，自己那份与无关文件不动', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tiAgent-lnk-'));
    try {
      writeFakeLink(dir, 'Electron.lnk', AUMID);
      writeFakeLink(dir, APP_SHORTCUT_NAME, AUMID);
      writeFakeLink(dir, 'Chrome.lnk', 'Chrome.5ELVE6BWJ6Z7ADYU7UAHCV5AGQ');

      const removed = purgeForeignShortcuts([dir], AUMID, APP_SHORTCUT_NAME);
      expect(removed).toEqual([join(dir, 'Electron.lnk')]);
      expect(foreignShortcuts([dir], AUMID, APP_SHORTCUT_NAME)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('目录不存在就当没有外人，不报错', () => {
    const missing = join(tmpdir(), 'tiAgent-lnk-missing');
    expect(foreignShortcuts([missing], AUMID, APP_SHORTCUT_NAME)).toEqual([]);
    expect(purgeForeignShortcuts([missing], AUMID, APP_SHORTCUT_NAME)).toEqual([]);
  });
});
