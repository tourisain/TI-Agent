# 内核沙箱启动器（Windows）

`TiSandbox.exe` 只有一个职责：把一条命令放进**操作系统内核**的约束里跑起来。

- **Job Object**：同时活动进程数上限、整棵进程树的内存上限、超时后由内核杀掉整棵树，
  以及主进程退出时句柄关闭即连带清场（不留孤儿进程）。
- **AppContainer（可选严格档）**：命令放进容器，进程拿不到别的用户 SID，
  默认读不到用户目录与其它项目 —— 只有被显式授权的目录才读得到。

## 为什么用 C#，不用 Go

仓库里已有 Go（`helper/`，远端 helper）。但 Go 需要用户先装 Go 工具链才能构建，
而 `csc.exe` 是 Windows 自带的 .NET Framework 编译器：普通用户机器与 CI 的 Windows
runner 上都现成可用，零安装、零工具链依赖。启动器只有 14 KB，用 C# 5 语法写就够。

## 构建

```
node scripts/build-sandbox-launcher.ts
```

产物在 `vendor/ti-sandbox/TiSandbox.exe`，随包分发（见 `electron-builder.yml` 的
`extraResources`）。`scripts/prepare-runtime.ts` 在打包前会自动构建它。

## 用法

```
TiSandbox.exe [--cwd <目录>] [--timeout <秒>] [--max-processes <n>] [--max-memory <字节>]
              [--appcontainer <profile>] [--appcontainer-sid <profile>] [--no-network]
              [--print-integrity] [--no-inherit] -- <程序> [参数...]
```

退出码透传子进程的退出码；超时被杀时返回 124。

## 已知边界

- 只约束**子进程**。主进程里的 read/write/edit 工具不走这里，它们的路径判定仍靠应用层。
- **写隔离（低完整性）在普通用户机器上做不到**：低完整性进程执行不了普通完整性级别的程序
  （内核的 no-execute-up 规则），所以要跑的 Git Bash 整棵运行时都得是低完整性；
  而实测普通用户降不了目录的完整性标签（`icacls` 返回成功但标签没变，只有单文件可以），
  目录联接也不能当可执行文件路径（内核返回 ERROR_DIRECTORY）。
- **AppContainer 多数机器上不可用**：内核会拒绝非管理员进程创建 AppContainer 进程
  （错误 50）。所以调用方要先探测，探测不通就退回 Job Object 的进程限额并如实说明。
