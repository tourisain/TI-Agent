/**
 * 原子写：先写同目录的临时文件再改名。
 *
 * 直接覆写的话，进程写到一半被杀或断电，磁盘上留下的是半截文件 ——
 * 下一轮模型读到半截内容，edit 的 oldText 对不上，就一轮轮空转。
 *
 * 两处细节：
 * - 符号链接按真实路径写（写穿链接）：改名会把链接本身换成普通文件，链接关系就没了。
 * - 权限跟着原文件走：临时文件默认没有可执行位，脚本改完就不能执行了。
 *
 * 代价是硬链接会断（另一个名字仍指向旧内容）—— 少见，比半截文件划算。
 */
import { randomUUID } from 'node:crypto';
import { chmod, lstat, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

export async function writeFileAtomic(path: string, content: string): Promise<void> {
  let target = path;
  let mode: number | undefined;
  try {
    const stat = await lstat(path);
    mode = stat.mode & 0o777;
    if (stat.isSymbolicLink()) {
      target = await realpath(path);
      mode = (await lstat(target)).mode & 0o777;
    }
  } catch {
    // 新文件：没有原权限，用默认。
  }
  const temporary = join(dirname(target), `.${basename(target)}.ti-agent-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, content, 'utf8');
    if (mode !== undefined) await chmod(temporary, mode);
    await rename(temporary, target);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}
