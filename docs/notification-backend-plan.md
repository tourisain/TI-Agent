# 通知中心对接上游网站后端：设计与实施方案

> 状态：**方案文档，尚未实现**。本文给出可落地的接口定义、数据结构、实现步骤与风险点，确认后再动代码。
>
> 背景：Canvas 下线后通知中心失去了唯一数据源（`todo_items.notice_at` 只由 Canvas 作业同步写入），铃铛保留但列表恒空。本方案让它能接住「上游网站后端向用户推送通知」。

---

## 一、目标与边界

### 要解决的

上游网站有一套后端，能向已安装客户端推送通知（公告、更新、活动提醒等）。客户端要能：

1. **主动拉取**：启动与定时检查时向服务端问「有没有新通知」。
2. **实时接收**：服务端主动推（可选，第二阶段）。
3. **可靠落地**：通知存本地，重启后还在；已读状态与通知本身分开存。
4. **不打扰**：遵守用户的免打扰设置，只在该弹桌面通知时才弹。

### 明确不做的

- **不做账号系统**：不引入登录、不做用户身份。客户端只用一台机器的本地标识（见 §三）。
- **不把数据交给服务端**：通知内容由服务端下发，客户端只存不改。
- **不替换现有通知中心 UI**：铃铛、列表、已读/全部已读、免打扰都保留，只换数据来源。

### 与「本地优先」的关系

通知是**唯一的例外**：其他数据全在本机，通知是服务端推给本机的。这是产品定位上的变化，要在隐私条款里写清楚（见 §七）。

---

## 二、整体架构

```
┌─────────────────┐        HTTPS         ┌──────────────────┐
│  TI Agent 客户端  │ ───────────────────▶ │  上游网站后端     │
│                 │ ◀─────────────────── │  通知 API        │
│  ① 拉取/接收     │      通知载荷        └──────────────────┘
│  ② 落库          │
│  ③ 广播到界面    │
│  ④ 桌面通知      │
└─────────────────┘
```

**数据流**：

1. 客户端用本地 `installationId` 请求 `GET /api/notifications?since=<cursor>`。
2. 服务端返回该设备未读的通知列表（含游标）。
3. 客户端按 `id` 去重落库（同一 id 只存一条，重复拉取不产生副本）。
4. 客户端把新通知广播给渲染层（`notifications:state`），铃铛角标更新。
5. 若用户没开免打扰，用 Electron 的 `Notification` 弹一条系统通知。

**关键设计点**：**本地存储是真相源**。服务端只提供「有什么新通知」，客户端存下之后即使离线也能翻看历史。这与「会话记录在本机」的既有原则一致。

---

## 三、设备标识：不用账号，用安装标识

服务端要能区分「哪台设备」，但客户端不该有账号系统。

**方案**：客户端首次启动生成一个随机 UUID（`installationId`），存在 `workspace_settings` 表：

```
key = 'notification_installation_id'
value = '<uuid>'
```

请求时带上：

```http
GET /api/notifications?installationId=<uuid>&since=<cursor>
Authorization: Bearer <token>
```

**`token` 怎么来**：这是唯一需要用户参与的地方。三个选项：

| 方案                                    | 用户操作     | 适合               |
| --------------------------------------- | ------------ | ------------------ |
| A. 设置页填「通知服务地址 + 令牌」      | 手动粘贴     | 站点自己发放，灵活 |
| B. 首次打开时输入站点地址，自动换取令牌 | 输入一次地址 | 站点有注册流程     |
| C. 硬编码官方站点 + 匿名令牌            | 无           | 只有官方服务时     |

**建议 A**（与现有的「连接」「远程」「模型供应商」设置项一致）：设置 › 内置能力 › 通知服务，加「服务地址」与「访问令牌」两个输入框。留空 = 不启用通知服务，界面保持现在的样子。

> 客户端不主动向任何地址发请求 —— 用户填了地址才发。这与隐私条款「除下表列出的情形外，本软件不主动向任何地址发送数据」的写法一致，新增一行即可。

---

## 四、接口设计

### 4.1 拉取通知

```http
GET {baseUrl}/api/notifications?since={cursor}&limit=50
Authorization: Bearer {token}
```

响应：

```json
{
  "cursor": "2026-10-30T12:00:00Z",
  "items": [
    {
      "id": "ntf_01HX...",
      "title": "新版 2.3.1 已发布",
      "body": "修复了若干问题，建议升级。",
      "href": "https://tiagent.net/download",
      "createdAt": "2026-10-30T11:30:00Z",
      "severity": "info",
      "actions": [{ "label": "查看", "url": "https://tiagent.net/download" }]
    }
  ]
}
```

| 字段        | 类型                              | 说明                                                                       |
| ----------- | --------------------------------- | -------------------------------------------------------------------------- |
| `id`        | string                            | **服务端保证全局唯一且稳定**。客户端按它去重，重复 id 覆盖旧记录而不是新增 |
| `title`     | string                            | 单行，标题栏与通知中心列表都用它                                           |
| `body`      | string                            | 可空，多行正文（Markdown 不解析，按纯文本渲染）                            |
| `href`      | string?                           | 点击通知时打开的 URL（http/https 才会打开，其它协议忽略）                  |
| `createdAt` | ISO 8601                          | 服务端时间；客户端按它排序，不信任本地时钟做「最近」判断                   |
| `severity`  | `info` \| `warning` \| `critical` | 决定图标与是否强提示                                                       |
| `actions`   | 数组?                             | 可选的行动按钮，最多 3 个                                                  |
| `cursor`    | string                            | 下次拉取带上；服务端返回「比这个游标更新的」                               |

**cursor 语义**：服务端返回的游标，客户端存下来下次带上。客户端只做「增量拉取」，不做全量对账。

### 4.2 拉取失败时的降级

- 网络失败：静默重试（指数退避，上限 5 分钟一次），**不弹错误提示**。通知拉不到不该打扰用户。
- 令牌失效（401）：停止重试，在设置页标记「通知服务需要重新认证」，其余功能不受影响。
- 服务端返回 5xx：同网络失败。

### 4.3 实时推送（第二阶段，可选）

若服务端支持 WebSocket / SSE：

```
wss://{baseUrl}/api/notifications/stream?installationId=<uuid>
```

连接建立后服务端推同样的载荷格式。客户端收到即落库并广播。

**建议先不做**：拉取已经能满足「用户打开软件看到新通知」，实时推送的收益取决于服务端能力，而长连接在 Electron 里要处理断线重连与后台节流。先把拉取跑通，实时推送作为第二阶段。

---

## 五、数据结构与存储

### 5.1 新表

```sql
CREATE TABLE IF NOT EXISTS remote_notifications (
  id TEXT PRIMARY KEY,          -- 服务端给的唯一 id
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  href TEXT,
  severity TEXT NOT NULL DEFAULT 'info',
  actions TEXT,                 -- JSON 数组
  created_at TEXT NOT NULL,
  received_at TEXT NOT NULL,    -- 客户端收到的时刻
  read_at TEXT                   -- 本地已读时刻（与通知本身无关，服务端不知道）
);
CREATE INDEX IF NOT EXISTS idx_remote_notifications_created
  ON remote_notifications(created_at DESC);
```

**要点**：

- `read_at` 存在**本地**，不回传服务端。服务端不需要知道用户读没读（没有账号体系，跨设备也没意义）。
- `received_at` 记本地时刻，用于「刚收到」这类本地判断。
- 服务端可以删掉旧通知，客户端的旧记录保留（本地是真相源）。

### 5.2 要改的现有结构

| 位置                                                        | 改什么                                                                                                  |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `src/shared/notifications.ts`                               | `NotificationSource` 加 `'remote'`；`NotificationItem.href` 的 `kind` 加 `'url'` 分支                   |
| `src/shared/notifications.ts`                               | `NotificationState.refresh` 的 key 类型跟着加                                                           |
| `src/main/notifications/index.ts`                           | `notificationState()` 合并两个来源（本地 todo + 远端）                                                  |
| `src/main/database.ts`                                      | 加 `remote_notifications` 表；`SCHEMA_VERSION` 加一 + 写迁移                                            |
| `src/main/settings/prefs.ts`                                | 存 `notification_base_url`、`notification_token`、`notification_cursor`、`notification_installation_id` |
| `src/renderer/features/notifications/NotificationsView.tsx` | 按来源分组显示；`href.kind === 'url'` 时走 `openExternalLink`                                           |

### 5.3 合并两个来源

```ts
function notificationState(filter: NotificationFilter = 'all'): NotificationState {
  const todos = filter === 'all' || filter === 'todo' ? todoNotifications() : [];
  const remote = filter === 'all' || filter === 'remote' ? remoteNotifications() : [];
  const items = [...todos, ...remote].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {
    items: items.slice(0, 200),
    totalCount: items.length,
    unreadCount: items.filter((item) => !item.readAt).length,
    snoozedUntil,
    refresh: {
      todo: { lastSuccessAt: null, error: null },
      remote: { lastSuccessAt: remoteLastSuccessAt, error: remoteLastError },
    },
  };
}
```

`NotificationState.refresh` 现在是 `Record<NotificationSource, ...>`，加一个 source 就要加一个 key —— 类型层面会强制所有地方同步改好，不会漏。

---

## 六、实现步骤

按「每一步都能独立验收」拆：

| 步骤 | 做什么                                                              | 验收                                               |
| ---- | ------------------------------------------------------------------- | -------------------------------------------------- |
| 1    | 加 `remote_notifications` 表 + v8→v9 迁移 + 单测                    | 迁移后旧库正常打开，新库有这张表                   |
| 2    | 设置页加「通知服务」分区（地址、令牌、启用开关）                    | 能存能读，界面在设置 › 内置能力                    |
| 3    | 主进程加 `fetchRemoteNotifications()`（纯函数 + 可注入的 fetch）    | 单测：解析正确、401 停重试、5xx 退避、重复 id 去重 |
| 4    | 落库 + 合并进 `notificationState()` + 广播                          | 拉一次，铃铛角标变 1，列表能看到                   |
| 5    | 定时拉取（接进现有的通知刷新定时器）                                | 手动改服务端数据，等一个周期能看到                 |
| 6    | 桌面通知：遵守免打扰，只对 `warning`/`critical` 强提示              | 免打扰期间不弹                                     |
| 7    | 点击通知的行为：`href.kind` 分流（url 走系统浏览器，todo 走应用内） | 点列表项能跳对                                     |
| 8    | 设置页显示连接状态（上次成功 / 错误原因）                           | 令牌失效时能看出来                                 |
| 9    | （可选）实时推送                                                    | —                                                  |

**第 3 步的关键**：把 HTTP 调用与状态变更分开。`fetchRemoteNotifications()` 只负责「拿到并解析」，落库与广播在外面。这样解析逻辑可以纯单测，不碰 Electron。

---

## 七、需要同步的文档与合规

| 位置                                             | 改什么                                                                                                                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/privacy.md`                                | 「本软件会联网的位置」加一行：用户配置的通知服务地址；「运行 Agent 时发送到模型服务的内容」不动（通知不是发给模型的）；「数据保存在本机」说明服务端下发什么就存什么 |
| `docs/terms.md`                                  | 附录联网位置表加一行；如需说明「通知由第三方服务提供」也写一句                                                                                                      |
| `docs/DEVELOPMENT.md`                            | 加「通知服务的接入点」一节                                                                                                                                          |
| `README.md`                                      | 如果通知中心要对外宣传，加一条                                                                                                                                      |
| `src/renderer/features/settings/search-index.ts` | 设置项加进搜索索引                                                                                                                                                  |

**合规要点**：通知内容由第三方服务端提供并下发到本机 —— 这与「所有数据保存在本机」的表述有张力，隐私条款要写准确：「通知内容由你配置的通知服务下发并保存在本机」。

---

## 八、风险与取舍

| 风险             | 说明                                             | 应对                                                                                |
| ---------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------- |
| **隐私定位冲突** | 「数据全在本机」是核心卖点，接服务端推送会削弱它 | 做成**可选且默认关闭**；条款写清楚；不推送任何本机数据（只带 installationId）       |
| **服务端单点**   | 服务挂了 = 没有通知                              | 静默降级，其他功能不受影响                                                          |
| **伪造通知**     | 令牌泄露后别人能推恶意内容                       | 只渲染纯文本（不解析 Markdown/HTML）；`href` 只允许 http/https；`actions` 最多 3 个 |
| **通知轰炸**     | 服务端推太多                                     | 客户端限流：每小时最多弹 5 条桌面通知，超出的只在铃铛里                             |
| **时钟偏移**     | 服务端时间与本地时间不一致                       | 排序用服务端 `createdAt`；「刚刚」这类相对表述以 `receivedAt` 为准                  |
| **重复推送**     | 服务端重试或客户端重拉                           | 按 `id` 去重（`INSERT OR REPLACE`），不会产生副本                                   |
| **旧通知堆积**   | 服务端不删，客户端一直存                         | 客户端保留最近 500 条，超出的删最老的                                               |

---

## 九、需要你拍板的点

1. **通知服务的接入方式**：§三 的 A / B / C 选哪个？建议 A（手动填地址 + 令牌），与现有设置项一致。
2. **实时推送要不要**：§4.3 是可选项。服务端支持 WebSocket 的话可以一起做，否则先做拉取。
3. **通知的默认可见性**：服务端下发的通知是否默认已读？我建议**默认未读**（用户自己点开）。
4. **是否要「通知服务」独立分区**：放在 设置 › 内置能力 里（与「网络」「联网搜索」并列），还是单独开一个分区？

---

## 附：现状速查（实现时要改的地方）

| 文件                                                        | 现状                                                                       |
| ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| `src/shared/notifications.ts`                               | `NotificationSource = 'todo'`；`href` 只有 `todo`                          |
| `src/main/notifications/index.ts`                           | `notificationState()` 只读 `todoNotifications()`；`refresh` 报 null        |
| `src/main/todo/index.ts`                                    | `todoNotifications()` 读 `todo_items` 的 `notice_at`（Canvas 下线后恒空）  |
| `src/main/notifications/system.ts`                          | `armSystemNotifications()` 弹桌面通知；`NOTIFICATIONS_SNOOZE_KEY` 管免打扰 |
| `src/renderer/features/notifications/NotificationsView.tsx` | 列表、已读、免打扰的完整 UI，已经能用                                      |
| `src/renderer/app/notifications.ts`                         | 渲染层的通知 store 与 IPC 订阅                                             |
| `src/preload/notifications.ts`                              | `window.tiAgent.notifications` 命名空间                                    |
| `src/main/database.ts`                                      | `notifications` / `notification_refreshes` 两张表已在 v7→v8 迁移里删掉     |

**好消息**：UI、IPC、免打扰、桌面通知全都还在且能跑，接后端主要是**补数据源**，不是重写。
