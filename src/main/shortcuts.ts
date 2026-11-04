/**
 * 任务栏身份自愈：带我们 AppUserModelID 的快捷方式只能有一份，而且必须是我们自己写的那份。
 *
 * 为什么会有外人抢身份：Windows 的任务栏按 AppUserModelID 认人 —— 谁注册了这个 ID，
 * 任务栏条目就用谁的名字与图标。曾经有一份开发期留下的 Electron.lnk 挂着同一个 ID，
 * 任务栏显示的就成了「Electron」和 Electron 的默认图标（应用本身一切正常）。
 * 删掉那份残留、让外壳重新解析，名字与图标才回到 TI Agent。
 */
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** 我们自己的快捷方式文件名：带这个 AUMID 的其他名字都算外人。 */
export const APP_SHORTCUT_NAME = 'TI Agent.lnk';

/** Electron 把 AppUserModelID 以 UTF-16 字符串写进快捷方式的属性库，按字节找得到。 */
function carriesAumid(bytes: Buffer, aumid: string): boolean {
  return bytes.indexOf(Buffer.from(aumid, 'utf16le')) >= 0;
}

/**
 * 找出挂着这个身份、却不是我们自己那份的快捷方式。
 *
 * 只看开始菜单与任务栏固定区这两层：安装器与应用都把快捷方式写在那里。
 */
export function foreignShortcuts(dirs: string[], aumid: string, keepName: string): string[] {
  const found: string[] = [];
  for (const dir of dirs) {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!name.toLowerCase().endsWith('.lnk')) continue;
      if (name === keepName) continue;
      try {
        if (carriesAumid(readFileSync(join(dir, name)), aumid)) found.push(join(dir, name));
      } catch {
        // 读不了就当它不是：宁可不删，也不要删错。
      }
    }
  }
  return found;
}

/** 删掉这些外人留下的身份占位者，返回删掉的文件。 */
export function purgeForeignShortcuts(dirs: string[], aumid: string, keepName: string): string[] {
  const removed: string[] = [];
  for (const file of foreignShortcuts(dirs, aumid, keepName)) {
    try {
      rmSync(file, { force: true });
      removed.push(file);
    } catch {
      // 删不掉就算了：它只影响任务栏显示，不影响应用本身。
    }
  }
  return removed;
}
