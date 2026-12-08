/**
 * 「用 TI Agent 打开」：把命令行带上来的文件变成一条新会话草稿的附件。
 *
 * Windows 通过安装器注册的 OpenWithProgids 把文件路径当作参数传进来（`"...\TI Agent.exe" "D:\a.md"`）。
 * 首次启动看 process.argv，已在运行时看 second-instance 的新 argv —— 两个入口共用这里。
 */
import { statSync } from 'node:fs';
import { BrowserWindow } from 'electron';
import type { ChatMediaView } from '../shared/api';
import { stagePathsAsMedia } from './agent/media';

/**
 * 从 argv 里挑出「确实是文件」的那些。
 *
 * 开关（`--hidden`、`--squirrel-firstrun` 之类）与 Electron 自己的参数都不是文件；
 * 参数里本来就可能出现不存在的路径（拖动图标时的占位），判断不了就当没有。
 */
export function fileArguments(argv: readonly string[]): string[] {
  return (
    argv
      // 第 0 个是 exe 自己。
      .slice(1)
      .filter((arg) => arg !== '' && !arg.startsWith('-'))
      .filter((arg) => {
        try {
          return statSync(arg).isFile();
        } catch {
          return false;
        }
      })
  );
}

/** 把文件登记成附件并推给界面；没有文件或界面还没起来就安静返回。 */
export function openFilesAsDraft(argv: readonly string[]): ChatMediaView[] {
  const paths = fileArguments(argv);
  if (!paths.length) return [];
  let views: ChatMediaView[];
  try {
    views = stagePathsAsMedia(paths);
  } catch (error) {
    // 超限、文档技能未就绪这些不该让应用起不来：记一笔，界面照常开。
    console.error('[files] 打开文件失败', error);
    return [];
  }
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('chat:open-draft', views);
  }
  return views;
}
