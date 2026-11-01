/**
 * electron-builder 的下载镜像：固化在这里，出包不必每次手动设环境变量。
 *
 * 为什么：electron-builder 自己从 GitHub 拉 electron 本体（158MB）与 winCodeSign/nsis。
 * 大陆网络直连 GitHub 会先卡满 100 秒 TCP 超时再报错（实测 ETIMEDOUT 20.205.243.166:443），
 * 忘了设 ELECTRON_MIRROR 就直接出包失败。镜像写死之后缓存键（URL 哈希）也稳定，
 * 同一版本只下一次，之后出包不再碰网络。
 */
export const ELECTRON_MIRROR = 'https://registry.npmmirror.com/-/binary/electron/';
export const BUILDER_BINARIES_MIRROR =
  'https://registry.npmmirror.com/-/binary/electron-builder-binaries/';

/** 已显式设置的环境变量优先：境外网络或换源时不必改代码。 */
export function applyBuilderMirrors(env: NodeJS.ProcessEnv = process.env): void {
  env.ELECTRON_MIRROR ??= ELECTRON_MIRROR;
  env.ELECTRON_BUILDER_BINARIES_MIRROR ??= BUILDER_BINARIES_MIRROR;
}
