---
name: todo
description: 个人待办：查询、创建、完成、删除，按截止时间进日历
---

# 待办

待办都是本机自己记的，统一在 TODO 列表。

## 命令（Bash 内 ti）

- `ti query_todos '{}'`：个人待办（含已完成开关）
- `ti save_todo`：创建/更新待办（标题、备注、截止时间）
- `ti remove_todo`：删除个人待办

## 指引

- 截止时间临近需要提醒时，用 curriculum 的 create_event 写入日历
- 通用：`ti help` 查看全部命令与参数；不确定就先 help，不要猜测
