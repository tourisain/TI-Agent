# 自带搜索工具 rg / fd（Agent 的 grep / find）

TI Agent 内核（Pi）的 `grep` / `find` 工具不在进程内实现，而是 spawn 外部的
ripgrep（`rg`）与 fd。用户机器上通常没有这两个程序：Pi 自身的兜底是从
GitHub Releases 直连下载，大陆网络下大概率失败，失败后工具持续报错。
因此随包带上，主进程启动时把平台对应目录前插进 PATH，Pi 的 PATH 探测会直接命中，
不再触发下载。Windows 使用本目录（打包后为 `resources/bin`）。
接线见 `src/main/terminal/mingit.ts` 的 `prependRuntimePath()`。

| 工具   | 版本   | 来源                                                                                                       | 发布物 SHA256                                                      |
| ------ | ------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| rg.exe | 15.2.0 | <https://github.com/BurntSushi/ripgrep/releases/download/15.2.0/ripgrep-15.2.0-x86_64-pc-windows-msvc.zip> | `71b2fef860abe467217a538ff31de02f5258807c0129f771846f87bd029aafc5` |
| fd.exe | 10.5.0 | <https://github.com/sharkdp/fd/releases/download/v10.5.0/fd-v10.5.0-x86_64-pc-windows-msvc.zip>            | `a227701b8551c35a9931d9f6da75503cf86d88e182d71fb849a70864c5d57cd7` |

- 架构为 x86_64-pc-windows-msvc（随包发布物只面向 Windows）。
- 文件为未修改的官方发布二进制；2026-10-15 下载时核对了 GitHub Release API 的 asset digest。
- 许可证：ripgrep 双许可（UNLICENSE / MIT），fd 双许可（MIT / Apache-2.0），
  见同目录 `LICENSE-ripgrep-*.txt` 与 `LICENSE-fd-*.txt`，随应用一起分发。

> 2026-11 起产品只支持 Windows，macOS 与 Linux 的随包发布物已删除（原先的 `darwin-arm64/`
> 目录与 macOS 的发布物校验值一并从本文件移除）。

## 升级步骤

1. 从 release 页下载对应平台 zip，核对发布物 SHA256，取 `rg.exe` / `fd.exe` 覆盖本目录。
2. 更新本文件表格里的版本、来源与 SHA256。
3. 在 `CHANGELOG.md` 补一条变更记录。
