/**
 * 启动失败的自救：数据文件坏掉时，用户最需要的是「还能打开」和「东西还在」。
 *
 * 原先的唯一出路是弹一句原始报错后退出，用户既不知道发生了什么，也没有任何按钮可按。
 * 这里只做两件事：认出「数据损坏」这类错误，并给出备份、重置、重启三个明确选择。
 * 重置一律先把整个数据目录改名留档，绝不当场删除 —— 用户改主意时还能翻回来。
 */
import { app, dialog } from 'electron';
import { renameSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * 是不是「数据文件坏了」。
 *
 * 覆盖三类：SQLite 文件损坏或根本不是数据库、JSON 配置解析失败、文件被截断。
 * 版本过高（「由更新版本的 TI Agent 创建」）不算损坏 —— 那种情况重置只会白丢数据，
 * 正确出路是让用户换回新版，所以在这里明确排除。
 */
export function isCorruptionError(error: unknown): boolean {
  const text =
    error instanceof Error ? error.message + ' ' + String(error.cause ?? '') : String(error ?? '');
  if (/由更新版本的 TI Agent 创建/.test(text)) return false;
  return /SQLITE_CORRUPT|database disk image is malformed|file is not a database|SQLITE_NOTADB|Unexpected end of JSON|JSON at position|unexpected end of file/i.test(
    text,
  );
}

/** 把整个数据目录改名留档，返回留档路径；改名失败返回 null（不删任何东西）。 */
export function backupUserData(): string | null {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const source = app.getPath('userData');
  const name = source.split(/[\\/]/).pop() ?? 'ti-agent';
  const target = join(dirname(source), name + '.broken-' + stamp);
  try {
    renameSync(source, target);
    return target;
  } catch {
    return null;
  }
}

const RELAUNCH = 1;
const RESET = 0;

/**
 * 启动失败时的选择框。返回是否走了重置（调用方据此决定要不要退出）。
 *
 * 用同步弹窗：此刻还没有可用的界面，异步框没人接得住。
 * 备份失败就不重置 —— 宁可让用户手动处理，也不无声丢数据。
 */
export function offerStartupRecovery(message: string): boolean {
  const choice = dialog.showMessageBoxSync({
    type: 'error',
    title: 'TI Agent 无法启动',
    message: '本地数据读不出来，TI Agent 打不开。',
    detail: [
      '原始错误：' + message,
      '',
      '「备份并重置」会把整个数据目录改名留档，然后以空数据启动：会话历史、工作区与设置都不在了，留档可以找回。',
      '如果只是升级后才打不开，先换回上一个版本试试，别急着重置。',
    ].join(String.fromCharCode(10)),
    buttons: ['备份并重置后启动', '重启试试', '退出'],
    defaultId: RELAUNCH,
    cancelId: 2,
    noLink: true,
  });
  if (choice === RELAUNCH) {
    app.relaunch();
    app.exit(0);
    return false;
  }
  if (choice !== RESET) return false;
  const backup = backupUserData();
  if (!backup) {
    dialog.showErrorBox(
      '没能备份，先不重置',
      '数据目录被占用或权限不足，改名失败。请完全退出 TI Agent 后手动重命名数据目录，再重新启动。',
    );
    return false;
  }
  app.relaunch();
  app.exit(0);
  return true;
}
