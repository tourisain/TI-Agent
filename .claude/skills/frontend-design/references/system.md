# 设计系统：怎么定、怎么用

## 为什么先定系统

没有系统时的典型症状：同一个圆角在五个文件里写了五个值；字号随手取 `14px` / `0.875rem`；颜色靠「看起来差不多」的十六进制。改一次主题要翻几十个文件。

系统不是额外工作量，是把重复劳动一次性做完。

## token 分层

### 颜色

按「用途」分层，不要按「色相」分层：

```
--surface-canvas     页面底色
--surface-raised     卡片、浮层
--surface-sunken     凹陷区域（输入框槽、代码块底）
--text-primary       正文与标题
--text-secondary     次要说明
--text-muted         极次要（占位、版权）
--border-subtle      分隔线、卡片描边
--border-strong      强调边框、聚焦环
--accent             强调色（主按钮、选中态、链接）
--danger / --warning / --success   语义色
```

每个用途给 1–3 档（如 `--text-primary` 与 `--text-primary-muted`），不要给一整套同色相的深浅 —— 那是主题文件的事，不是组件的事。

### 字号

用固定阶梯，不要连续值：

```
--text-xs   12px   辅助信息、时间戳
--text-sm   13px   次要说明、表格
--text-base 15px   正文
--text-lg   17px   卡片标题
--text-xl   21px   区块标题
--text-2xl  28px   页面标题
--text-3xl  36px   展示型大标题
```

正文行高 1.6，标题 1.2–1.3。

### 间距

```
--space-1  4px
--space-2  8px
--space-3  12px
--space-4  16px
--space-6  24px
--space-8  32px
--space-12 48px
--space-16 64px
```

内容内部的间隙用 2/3/4，分区用 8/12/16。

### 圆角

```
--radius-sm  4px    输入框、标签
--radius-md  8px    按钮、卡片
--radius-lg  16px   浮层、面板
--radius-full 999px 药丸
```

### 动效

```
--duration-fast  120ms   悬停、焦点
--duration-base  200ms   展开、切换
--duration-slow  320ms   面板进出、首屏
--ease-standard cubic-bezier(0.2, 0, 0, 1)
--ease-exit     cubic-bezier(0.4, 0, 1, 1)
```

## 命名

`--用途-档位`，不写色相名：`--text-primary` 而不是 `--gray-900`；换主题时不用改组件。

## 从已有代码提取

1. `grep` 一遍 `font-size`、`padding`、`border-radius`、`#` 颜色，统计出现频次。
2. 高频值就是事实上的 token，先把它们收进 token 文件。
3. 长尾值逐个判断：是一次性例外就留着（并写注释），还是该被最近的一档吸收。
4. 提取完先跑一遍页面确认视觉没变，再逐步替换引用。

## 灰度起步

没有明确品牌色时，先用灰度搭完结构与层级。理由：层级问题在灰度下暴露得更清楚；彩色会掩盖对齐和间距的错误。

结构稳了再整体套一套色阶 —— 比先挑颜色再调结构省事。
