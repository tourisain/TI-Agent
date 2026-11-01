/**
 * macOS Seatbelt profile：内核强制文件写入边界。
 *
 * 规则按后匹配优先：默认全允许（网络按用户选择保持连通），再禁掉所有文件写入，
 * 最后只放行项目目录与临时目录。`/tmp` 与 `/var` 在 macOS 上是符号链接，
 * 真正落盘的是 `/private/tmp` 与 `/private/var`，profile 里要写真实路径。
 */

/** 临时目录：npm/pip 缓存与临时文件都重定向到这里。 */
const SCRATCH_PATHS = ['/private/tmp', '/private/var/folders'];

/** SBPL 字符串里的反斜杠与双引号要转义，项目路径可能带空格与中文。 */
function escape(path: string): string {
  return path.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * 生成 profile。
 *
 * @param projectDir 项目目录：工作区档允许写，只读档不允许。
 * @param writable 是否允许写项目目录（完全档不启用沙箱，只读档只写临时目录）。
 */
export function seatbeltProfile(projectDir: string, writable: boolean): string {
  const allowed = writable ? [projectDir, ...SCRATCH_PATHS] : SCRATCH_PATHS;
  return [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    ...allowed.map((path) => `(allow file-write* (subpath "${escape(path)}"))`),
    // 重定向到 /dev/null、伪终端这些设备节点也要能写。
    '(allow file-write* (subpath "/dev"))',
  ].join('\n');
}
