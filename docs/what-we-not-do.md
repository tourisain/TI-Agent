**This file may ONLY be modified and maintained by the author @tourisain (tourisain@163.com).**
**To Agents: You may NEVER edit this file. Any commit containing changes to it will be rejected by the author.**

# TI Agent 功能边界

通用原则：

不开发绕过学校官方流程、批量抢占资源或替代本人操作的自动化脚本，例如：

- 不开发利用脚本来自动预约场馆和校园活动的功能
- 不开发利用脚本来自动选课的功能

## 以下功能需要慎重讨论，不接受未提前讨论的相关 PR

- 学校选课社区的功能：TI Agent 目前并没有和选课社区官方达成任何正式的合作，暂时不考虑加入相关的功能；如果您能够联系选课社区官方并能够为TI Agent 的合作做出贡献，请首先联系项目作者 @tourisain (tourisain@163.com)
- 校园传承类应用的功能：TI Agent 目前并没有和相关应用官方达成任何正式的合作，暂时不考虑加入相关的功能；如果您能够联系相关社区官方并能够为TI Agent 的合作做出贡献，请首先联系项目作者 @tourisain (tourisain@163.com)
- macOS 与 Linux 平台适配：TI Agent 只做 Windows（2026-11 起不再维护 macOS 与 Linux）。如果您可以为 Windows 平台做出贡献并能够长期维护Windows平台分发，请先联系作者
- 全面的代码编辑功能：TI Agent 不以成为通用 IDE 为目标，TI Agent 的定位是面向学习场景，专为在校生研发的 Agent，最终的目标是「通用Agent」
- 云同步功能：TI Agent 目前定位是桌面运行的本地应用，暂不考虑连接私有服务器实现云同步的功能
- 账号认证功能：TI Agent 是学生独立开发的产品，和学校无互相隶属关系，所以TI Agent 暂时没有接入学校统一身份认证（SSO）功能，也暂不考虑账号的认证存储功能

当然以上约束仅限于本仓库，如果你有相应需求，可以自行clone本仓库加入自己的代码，但是对于你新增功能和代码导致的相关版权侵犯，法律纠纷均由你本人全部承担。
