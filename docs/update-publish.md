# 更新发布：产物、配置与步骤

TI Agent 的应用内更新走 **electron-updater + 自有 CDN**。打包时 electron-builder 已经把「更新源」写进安装包，本页只讲发布时要准备哪些文件、传到哪、按什么顺序传。

## 更新源配置（已生效）

`electron-builder.yml` 里两个平台指向同一个目录：

```yaml
win:
  publish:
    provider: generic
    url: https://tiagent.net/update/
    channel: latest
    useMultipleRangeRequest: false
mac:
  publish:
    provider: generic
    url: https://tiagent.net/update/
    channel: latest
    useMultipleRangeRequest: false
```

- `provider: generic` = 普通的静态文件目录，客户端直接去取 `latest.yml`（channel 名决定文件名）。
- `channel: latest` = 只发正式版；客户端 `autoUpdater.channel = 'latest'`、`allowPrerelease = false`，预发布不会被推给用户。
- `useMultipleRangeRequest: false` = 差分下载不要并发分片请求，对自建小带宽更稳。
- 应用里点「打开下载页」打开的也是 `https://tiagent.net/update/`。

出包后安装包里会带上这份配置（从 NSIS 安装包解出来实测确认）：

```yaml
# resources/app-update.yml
provider: generic
url: https://tiagent.net/update/
channel: latest
useMultipleRangeRequest: false
updaterCacheDirName: ti-agent-updater
```

**没有做 Authenticode 签名**：安装包与 exe 都是未签名的，Windows SmartScreen 会弹提示，差分更新也只校验文件与元数据一致，不校验签名。

## 要上传的三个文件

出包（`pnpm package:dist`）后 `dist/` 里就是发布产物，每个版本三个文件：

| 文件                                   | 作用                                            | 必需 |
| -------------------------------------- | ----------------------------------------------- | ---- |
| `TI-Agent-<版本>-win-x64.exe`          | 安装包本体                                      | ✅   |
| `TI-Agent-<版本>-win-x64.exe.blockmap` | 分块校验数据，**差分更新靠它**（只下变化的块）  | ✅   |
| `latest.yml`                           | 更新元数据：版本号、文件 URL、SHA-512、文件大小 | ✅   |

macOS 另需 `latest-mac.yml` + `.zip` + `.dmg`（本机是 Windows，未产出）。

### 保留最近三个版本

**`dist/` 与 CDN 目录都保留最近三个版本的安装包与 blockmap**，只删更老的：

```
https://tiagent.net/update/
├── latest.yml
├── TI-Agent-2.48.0-win-x64.exe           ← 当前版
├── TI-Agent-2.48.0-win-x64.exe.blockmap
├── TI-Agent-2.47.0-win-x64.exe           ← 上一版
├── TI-Agent-2.47.0-win-x64.exe.blockmap
└── TI-Agent-2.46.1-win-x64.exe           ← 再上一版
    └── TI-Agent-2.46.1-win-x64.exe.blockmap
```

理由：

- **差分更新要拿上一版的 blockmap**。electron-updater 算差分时读的是「当前已安装版本」那份 `.blockmap`（在客户端的更新缓存里），但服务端保留旧文件能兜住「缓存被清掉后重新下一份完整包」的路径。
- **更新失败要能回退**：用户装到一半失败、或新版本有 bug 时，重装旧版要还能下到包。
- 三个版本是够用的折中：再往前的版本几乎没人回退，每个包约 167 MB，占着 CDN 不值。

> `latest.yml` **永远只指向当前版本**，且只保留一份。它是「有更新吗」的唯一依据，历史版本的元数据不单独存。

当前版本 2.48.0 的实际校验值：

```
latest.yml
  version: 2.48.0
  url/path: TI-Agent-2.48.0-win-x64.exe
  size: 174754539
  sha512: lnzdJn4pDRkjgk2maHPdnGoSAfeaGrq+i/Q+1bzYBv5S/f0auRoicpIJ4V5aOYfo/GRfONRD1Ib3EcTzy1TsDg==

安装包 SHA256: 34cfc74cdf0f426de3919f4975dd60bcaf63d6484361af9123b6155c19b57f8c
blockmap SHA256: 6b1a19372f7117df148b9299eb85c8f7652c00d8de5a6d380a691d60abe0c1fb
```

> `latest.yml` 由 electron-builder 生成，**不要手改**；要重新出包就重跑 `package:dist`，让它自己算 sha512 与 size。

## 上传顺序（重要）

1. 先传 `TI-Agent-<版本>-win-x64.exe`（大文件，可能几分钟）。
2. 再传 `TI-Agent-<版本>-win-x64.exe.blockmap`。
3. **最后**传 `latest.yml`。

顺序反了会出事：客户端先拿到新 `latest.yml` 却下不到安装包，用户点「下载更新」直接失败。所以元数据永远最后传，且三个文件要在几分钟内传完（超过 `useMultipleRangeRequest` 的容忍时间就换一个时间窗再传）。

目录结构见上面「保留最近三个版本」一节。

旧版本的文件要留着：装新版的用户重装、或更新失败回退时还拿得到。

## 应用侧的行为（`src/main/update/index.ts`）

| 环节               | 行为                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| 检查时机           | 启动 30 秒后查一次，之后每 2 小时查一次；只有打包版且有窗口时才查                                 |
| 自动下载           | **关闭**（`autoDownload = false`）：只提示，不偷偷下                                              |
| 退出即装           | **关闭**（`autoInstallOnAppQuit = false`）：必须用户确认                                          |
| 下载               | 用户点「下载更新」后才开始，进度条实时显示                                                        |
| 安装               | 点「安装更新」→ `quitAndInstall(false, true)`：退出并安装，安装后自动重开                         |
| 「下次启动时提醒」 | 推迟安装时把标记写进设置；下次启动 5 秒后重新检查并复用下载缓存，只准备到「可安装」，仍要用户确认 |
| 降级               | 不允许（`allowDowngrade = false`）                                                                |
| 非 Windows/macOS   | 标记为「此平台不支持」，**不发起任何请求**                                                        |

界面位置：**设置 › 通用 › 软件更新**。下载完成时应用层会弹确认框（`UpdatePrompt`），此时用户可能已经离开设置页，所以提示挂在应用层而不是设置页里。

## 重新出包

```powershell
$root = 'D:\新建文件夹 (15)\TIAgent'
$pnpmExe = "$root\.tools\package-manager\node_modules\@pnpm\exe.win32-x64\pnpm.exe"
$env:PATH = "$root\.tools\node-v24.22.1-win-x64;$root\.tools\package-manager\node_modules\@pnpm\exe.win32-x64;$env:PATH"
& $pnpmExe --dir $root package:dist
```

下载镜像已经固化在 `scripts/package-dist.ts` 里，不必再手动设 `ELECTRON_MIRROR`。要换源就临时设同名环境变量覆盖：

```powershell
$env:ELECTRON_MIRROR = 'https://registry.npmmirror.com/-/binary/electron/'
```

版本号在 `package.json` 的 `version`；改版本号要重新出包，`latest.yml` 里的版本号才会跟着变。

出包后 `dist/` 里会有新版本的三个文件。**旧版本不要删**，保留最近三个（见上面「保留最近三个版本」）。

### Windows 上先出到临时目录

`dist/win-unpacked` 常常被内核句柄占着删不掉（上一版跑过就没释放），所以实际流程是**先出到 `dist-tmp`，冒烟过了再把三个文件搬回 `dist/`**：

```powershell
& node "$root\scripts\package-dist.ts" --config.directories.output=dist-tmp
# 冒烟（在 dist-tmp 的解包目录里跑，见下一节）
& node "$root\scripts\package-finish.ts"   # 冒烟过了：把 exe / blockmap / latest.yml 搬回 dist/，并回填文档里的校验值
# 再删掉超过三个的旧版本
```

`scripts/package-finish.ts` 搬完会把 `dist-tmp` 删掉；删不掉（冒烟跑完还有句柄没放开）只留一个空目录，不影响产物 —— 下次出包前先把它删掉即可。

`dist/win-unpacked` 因此可能停在旧版本上 —— 那是解包目录，不是发布产物，发布只认 `dist/` 里的三个文件。

## 全新安装验证（发布前做一次）

新用户视角的验收只有真装一遍才算数：先把旧版本与残留清干净，再装新包，确认它从**空用户状态**起来。

```powershell
# 1) 关掉正在运行的实例（否则安装与文件锁会打架）
Get-Process 'TI Agent' -ErrorAction SilentlyContinue | Stop-Process -Force

# 2) 清掉旧版本与残留：安装目录、用户数据、更新缓存、存储根、快捷方式、卸载注册项
#    用户数据在 %APPDATA%\ti-agent，更新缓存在 %LOCALAPPDATA%\ti-agent-updater

# 3) 静默安装（不弹选项页，只验「能装上、能起来」）
& .\dist\TI-Agent-<版本>-win-x64.exe /S

# 4) 首次启动：此时是空用户，应出现引导流程
& "$env:LOCALAPPDATA\Programs\TI Agent\TI Agent.exe"
```

要点：

- **用户数据要真的删掉**，否则测的是旧用户的延续，看不到首启引导与默认设置；
- 静默安装 `/S` 不弹安装选项页，要验选项页与快捷方式得手动装一次；
- 安装完先看首启能不能走完引导，再看设置、资料与会话功能是否正常。

## 出包后要做什么

**出包即可，不必自动安装验证。** 更新是用户自己的事，把包传上 CDN 让用户自己点更新就行。

出包后照例跑一遍本地产物的冒烟（确认打包版本能起来）：

```powershell
# 搬回 dist/ 之前冒烟，跑的是刚出出来的那份
& "$root\dist-tmp\win-unpacked\TI Agent.exe" --smoke-test
# 已经搬回 dist/ 的（package-finish 之后）：
& "$root\dist\win-unpacked\TI Agent.exe" --smoke-test
```

看到 `Smoke check passed: SQLite, renderer, preload isolation, Agent runtime (ESM), Bash PTY, analysis worker.` 就是好的（最后一项验的是代码分析的 worker 线程在打包产物里真的起得来）。

**不要顺手装一遍再卸载** —— 那会动用户的 `%APPDATA%\ti-agent`（笔记、设置、会话索引都在里面），而且会抢单实例锁让冒烟假通过。

> 需要真机验证时（比如改了安装器、快捷方式、托盘），再做完整的「图形化安装 → 运行 → 卸载」闭环。静默安装（`/S`）不弹选项页，验证不了安装选项页。
