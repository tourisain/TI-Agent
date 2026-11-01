---
name: docx
description: 创建、套模板、编辑、修复与比较 Word 文档：正式报告、申报书、策划书、公文与表单。要通读 Word 正文用 document-reading 技能。
---

# Word 文档（DOCX）

> **在 TI Agent 里怎么用**
>
> 1. **依赖文档组件**：由用户在「设置 › Skills」安装。未安装时本技能不可用。不要自行 pip install，不要升级或替换解析器。
> 2. **解释器路径不能写死**：先执行 `ti skill_script '{"skill":"docx","script":"scripts/xxx.py"}'`，返回 `python` 与 `script` 两个绝对路径，再用 bash 执行 `"<python>" "<script>" <参数>`，每个路径单独加引号。
> 3. **中文输出是 UTF-8**：脚本把中文按 stdout 编码输出，TI Agent 已把子进程的 Python 输出固定成 UTF-8；若输出仍出现乱码，在命令前加 `PYTHONIOENCODING=utf-8` 再试：`PYTHONIOENCODING=utf-8 "<python>" "<script>" <参数>`。
> 4. **本机没有 Word 渲染／转换程序**：不能渲染页面、不能转 PDF、不能逐页截图、不能做渲染验收。要看效果请用户在 Word 里打开。
> 5. **本机没有第三方 docx 库**：不要导入任何第三方 docx 模块，只用 Python 标准库（`zipfile` + `xml.etree`）直接操作 OOXML。
> 6. **和 document-reading 的分工**：要的是「这份文档里写了什么」——连续的正文、表格、脚注 —— 用 document-reading 技能；
>    要的是「这份文档是什么结构」或者要改它（改样式、套模板、填锚点、修分页），用本技能。
>    两个技能共用同一套 Python（文档组件自带），不冲突；别把同一份文件在两边来回倒腾。

## 选路线

| 目标                             | 路线          |
| -------------------------------- | ------------- |
| 读正文内容                       | 读正文        |
| 看样式、节、编号、域、批注、修订 | 读结构        |
| 说清两份文档差在哪               | 比较两份文档  |
| 改已有文档（主力）               | 修改已有文档  |
| 套模板、换视觉风格               | 套用模板      |
| 填 `@@...@@` 占位符              | 填充锚点      |
| 从零新建 docx                    | 从零新建 DOCX |

读正文也可以用 document-reading 技能。本技能的 `extract_docx_text.py` 更适合需要把表格、超链接、脚注尾注、批注、修订、文本框逐条落地成结构化数据的场合。

## 读正文

`scripts/extract_docx_text.py` 是「内容真相」读取器，纯标准库。它遍历 `word/document.xml`、文档关系、`footnotes.xml`、`endnotes.xml`、`comments.xml`、所有 `header*.xml` / `footer*.xml`，并解析 `mc:AlternateContent`，避免图形里的文字被重复计数。

```bash
"<python>" "<script>" <input.docx>                    # 纯文本
"<python>" "<script>" <input.docx> --format json      # 机器可读
"<python>" "<script>" <input.docx> --format markdown  # Markdown 摘要
```

参数以脚本 `--help` 为准，常用的有：

| 参数                                                 | 作用                                                     |
| ---------------------------------------------------- | -------------------------------------------------------- |
| `--format {text,json,markdown}`                      | 输出格式，默认 `text`                                    |
| `--revisions {accept,reject,raw}`                    | 修订读取策略，默认 `accept`（保留插入、丢弃删除）        |
| `--no-footnotes` / `--no-endnotes` / `--no-comments` | 关掉对应通道；正文确实引用到时会在 `WARNINGS` 分区报出来 |
| `--no-hyperlinks` / `--no-textboxes`                 | 关掉对应通道，不产生警告                                 |
| `--include-headers` / `--include-footers`            | 带上页眉页脚文本，**默认不带**                           |
| `--no-comment-markers`                               | 去掉正文里的 `[cmt:N]` 标记，但保留批注正文              |

文本模式下你会拿到：按阅读顺序的段落；超链接内联成 `label (→ target)`；脚注 `[fn:N]`、尾注 `[en:N]`、批注 `[cmt:N]` 内联标记，文末另有 `FOOTNOTES` / `ENDNOTES` / `COMMENTS` 分区；表格按行渲染成 `cell | cell | cell`；文本框内容单独放在 `TEXT BOXES` 分区；被丢弃的内容集中列在 `WARNINGS` 分区。

**正文段不等于全部内容。** 超链接、脚注尾注、批注、修订痕迹、文本框、页眉页脚都可能不在正文段里。做总结、核对、抽取引用时，按上表把通道打开，并对 `WARNINGS` 与 `revisions` 一并交代。

JSON 输出的顶层键：`file`、`options`、`body`、`footnotes`、`endnotes`、`comments`、`hyperlinks`、`textboxes`、`headers`、`footers`、`revisions`、`warnings`。`body` 里每个块有 `kind`（`paragraph` / `table`）、`style`、`styleName`、`text`、`runs`、`hyperlinks`、`footnoteRefs`、`endnoteRefs`、`commentRefs`、`fields`。

## 读结构

`scripts/read_docx_structure.py` 是「结构真相」读取器，同样纯标准库。

```bash
"<python>" "<script>" <input.docx> --json
"<python>" "<script>" <input.docx> --json --section sections,numbering,diagnostics
```

`--section` 可选值：`bookmarks,comments,contamination,diagnostics,fields,headerFooterParts,headings,hyperlinks,numbering,packaging,revisions,sections,settingsFlags,styles,summary`。

重点看这几条轴：

- `sections`：每节的类型、页面尺寸与页边距（mm）、栏数、`titlePg`、行号、页边框、页眉页脚 rId 引用。
- `styles`：完整样式字典 `byId`、`defaults`、正文里实际用到的样式直方图、`missingReferenced`（引用了但没定义）、`definedButUnused`、`headingsWithoutOutlineLvl`。
- `numbering`：`numId → abstractNumId → levels` 链路，每级带 `numFmt` / `lvlText` / `start` / `pStyle`，外加按 `numId` 的使用统计。
- `fields`：域指令全文与分类 `kind`（TOC / PAGE / REF / STYLEREF 等）。
- `contamination`：直接格式污染热力图（`pPrDirect`、`rPrDirectRuns`、脏段落比例）。
- `diagnostics`：分级发现（`severity` × `code` × `message`）。

问「这个模板哪里不对」时，`diagnostics` 是第一入口，每条都带稳定 `code` 和要动的 id 或路径。

## 比较两份文档

```bash
"<python>" "<script>" <before.docx> <after.docx>
```

输出 JSON：`summary`（段落 / 表格 / 图形 / 节的增减）、`structure`（节的类型与 `titlePg`）、`styles`（用到的段落样式直方图）、`annotations`（批注数与修订计数）、`references`（超链接、书签、各类域的计数）。

正文差异要自己用两次 `extract_docx_text.py` 对照，本脚本只比结构。

## 修改已有文档（主力）

X 路线：解包 → 精确改 XML → 重新打包 → 回读校验。

1. **解包**

   ```bash
   "<python>" "<script>" <in.docx> <workdir>
   ```

2. **精确改 XML**：用 read / edit 工具改解包目录里的这些文件。

   | 文件                                    | 改什么                                |
   | --------------------------------------- | ------------------------------------- |
   | `word/document.xml`                     | 正文段落、表格、域、分节符            |
   | `word/styles.xml`                       | 样式定义（`w:style`）                 |
   | `word/numbering.xml`                    | 编号定义（`w:abstractNum` / `w:num`） |
   | `word/header*.xml` / `word/footer*.xml` | 页眉页脚                              |

   只改 XML，**不要做裸字符串全局 replace**：同一段文字可能在多个 run 里重复，盲目替换会改坏结构。改完保持 XML 合法（标签闭合、属性引号、实体转义）。

3. **重新打包**

   ```bash
   "<python>" "<script>" <workdir> <out.docx>
   ```

   `pack_docx.py` 只是把目录压成 zip，**不会替你生成 `[Content_Types].xml`**。解包目录里的 `[Content_Types].xml` 与 `word/_rels/document.xml.rels` 必须原样保留，丢了 Word 打不开。

4. **回读校验**：见「交付前验收」。

要保住的东西：`w:sectPr`（节属性）、页眉页脚引用、`titlePg`、编号与样式的对应关系。改节拓扑、页眉页脚关系、编号关系属于高风险图结构操作，改完必须回读核对；仍有疑虑就告诉用户这类改动需要人工在 Word 里确认。

## 套用模板

`assets/styles/` 下三个文件都是**完整的 `<w:styles>` 根节点**，可以直接整体替换某个 docx 的 `word/styles.xml`。

| 文件                   | 风格               | 主要 styleId                                                                                                                                                                                            |
| ---------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `default_styles.xml`   | 通用正式文档       | `Normal`、`Heading1`–`Heading6`、`Title`、`Subtitle`、`Quote`、`ListBullet`、`ListNumber`、`TableGrid`、`Header`、`Footer`、`Hyperlink`、`TOCHeading`、`TOC1`–`TOC3`、`CommentText`、`CommentReference` |
| `academic_styles.xml`  | 学术论文／学位论文 | `Normal`、`Heading1`–`Heading3`、`Title`、`Subtitle`、`Quote`、`TableGrid`、`Header`、`Footer`、`Hyperlink`                                                                                             |
| `corporate_styles.xml` | 企业商务           | `Normal`、`Heading1`–`Heading4`、`Title`、`Subtitle`、`TableGrid`、`Header`、`Footer`、`Hyperlink`                                                                                                      |

做法：解包目标文档 → 用对应文件覆盖 `word/styles.xml` → 正文里用 `<w:pStyle w:val="Heading1"/>` 之类的 styleId 引用样式 → 重新打包 → 回读校验。

模板里已有哪些 styleId，用 manifest 校验：

```bash
"<python>" "<script>" <模板.docx> <manifest.json>
```

manifest 的 `style_requirements` 是 `{任意键: styleId}` 映射，脚本返回 `{template, manifest, ok, missingStyleIds}`；`ok` 为 false 时按 `missingStyleIds` 补样式。

换完样式要连带检查两件事：正文引用了模板没有的 styleId（`read_docx_structure.py --json` 里的 `styles.missingReferenced`），以及标题样式缺 `outlineLvl`（`styles.headingsWithoutOutlineLvl`）。

## 填充锚点

模板占位符用显式锚点，不要用随意编的花括号：

- `@@FIELD:name@@`、`@@FIELD:date@@`：单值字段
- `@@BLOCK:intro@@`：整块内容
- `@@TABLE:items@@`：表格区域
- `@@IMAGE:logo@@`：图片位置
- `@@RICH:summary@@`：富文本区域

规则：

1. 锚点尽量落在**单个 `w:t` 节点**里，不要跨 run，也不要跨段落。跨 run 的锚点没法安全替换。
2. 填之前先验原子性：

   ```bash
   "<python>" "<script>" <模板.docx>
   ```

   返回 `{file, ok, anchors:[{anchor, status, location, textNodeHits}]}`。`status` 为 `ok` 表示该锚点只命中一个 `w:t`；`cross_run` 表示被拆散了，要先在模板里合并成一个 run 再填。

3. 表格的重复行用**结构行克隆**：复制整行 `<w:tr>` 再改单元格文字。不要写模板循环语法，Word 不认。
4. 同一个锚点在文档里出现多次就不唯一。先改模板或换定位方式，不要盲目替换。

## 从零新建 DOCX

没有第三方 docx 库，最小 OOXML 包要自己写。目录结构：

```text
pkg/
├── [Content_Types].xml
├── _rels/
│   └── .rels
└── word/
    ├── document.xml
    ├── styles.xml          （可选）
    └── _rels/
        └── document.xml.rels
```

`[Content_Types].xml` — 声明 rels / xml 的 Default，以及 document.xml 与 styles.xml 的 Override：

```xml
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>
```

`_rels/.rels` — 指向 `word/document.xml`：

```xml
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>
```

`word/_rels/document.xml.rels` — 指向 `word/styles.xml`：

```xml
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>
```

`word/document.xml` — 正文，末尾必须带 `sectPr`：

```xml
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>文档标题</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>一、概述</w:t></w:r></w:p>
    <w:p><w:r><w:t>正文段落。</w:t></w:r></w:p>
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>
```

`w:pgSz` / `w:pgMar` 的单位是 twip（1/20 磅），上面是 A4 纵向、上下左右 2.54 cm。`word/styles.xml` 直接抄 `assets/styles/default_styles.xml`。

写完打包，然后回读校验：

```bash
"<python>" "<script>" <目录> <输出.docx>
```

## 结构性硬约束

- `w:p` = `pPr` → runs
- `w:r` = `rPr` → 文本类子节点（`w:t` / `w:delText` / `w:br` / `w:drawing` 等）
- `w:tbl` = `tblPr` → `tblGrid` → rows（`w:tr` → `w:tc` → `w:p`）
- `w:body` 以 `sectPr` 结尾
- 标题样式要带 `outlineLvl`，否则目录（TOC）与导航窗格失效
- 不要把直接格式（direct formatting）污染进正文；格式交给样式表管，除非用户明确要求保留
- `w:sectPr` 可以出现在段落属性里（分节符）也可以在 body 末尾（最后一节），改的时候两处都要看

## 表格与编号

表格和编号都是高风险结构，不是普通文本。

**表格**：只有行结构简单、不需要插关系、不涉及合并单元格时，才适合本地改。遇到下面这些情况就停下来报告，不要硬改：合并单元格有意义、重复表头行重要、底纹／边框／网格必须精确保留、套模板后单元格内的段落与 run 格式被污染。

**编号**：编号是 `num` 与 `abstractNum` 之间的图，不只是可见的数字。本地打补丁不安全的情况：编号定义要重建或重映射、分节重启要和页码系统联动、标题编号要和目录保持一致。改编号前先用 `read_docx_structure.py --json --section numbering` 把 `numId → abstractNumId → levels` 链路读出来。

## 修订痕迹

- 修订不是普通文本编辑：`w:del` 里是 `w:delText`，`w:ins` 里是 `w:t`，不要互换。
- 读的时候用 `--revisions accept|reject|raw` 明确策略（默认 `accept`：留插入、丢删除），并把用过的策略告诉用户。
- 写的时候不要破坏修订图：不要为了「干净」把 `w:ins` / `w:del` 直接删掉，除非用户明确要求接受修订。

## 不可用的能力

本机没有这些工具。遇到相关需求直接告诉用户做不了，不要反复尝试：

| 想做的事                                           | 状态               |
| -------------------------------------------------- | ------------------ |
| DOCX 转 PDF                                        | 不可用             |
| 渲染页面 / 逐页截图 / 渲染验收                     | 不可用             |
| DOCX ↔ Markdown / HTML 的通用格式转换              | 不可用             |
| 旧的原生 CLI 后端（.NET 运行时，源码未随技能提供） | 不可用             |
| 第三方 docx 库                                     | 不可用，只用标准库 |

替代做法：

- 转 PDF：请用户在 Word 里另存为 PDF。
- 看排版效果：请用户在 Word 里打开，把要修的地方描述清楚再回来改 XML。
- 转 Markdown：用 `extract_docx_text.py --format markdown` 拿正文摘要，它不是保真转换。

## 交付前验收

没有渲染能力，验收只能靠**回读**。写完文档后按顺序做：

1. **正文回读**：`extract_docx_text.py <out.docx>`，逐条核对正文、表格、超链接、脚注尾注、批注是否符合预期；有 `WARNINGS` 要交代。
2. **结构回读**：`read_docx_structure.py <out.docx> --json`，核对 `sections`（节、页面尺寸、页边距、`titlePg`、页眉页脚引用）、`styles`（`missingReferenced`、`headingsWithoutOutlineLvl`）、`numbering`、`diagnostics`（应为空或只剩已知项）。
3. **包完整性回读**：`unpack_docx.py <out.docx> <检查目录>`，确认 `[Content_Types].xml`、`_rels/.rels`、`word/document.xml`、`word/_rels/document.xml.rels` 都在。
4. **对比回读**（改动类任务）：`diff_docx_structure.py <before.docx> <out.docx>`，确认改动范围与预期一致，没有意外变更。

视觉问题（分页、页眉页脚显示、表格跨页、目录页码）在本机判定不了，明确告诉用户「请在 Word 里确认」，不要写「看起来没问题」。

## 反模式

1. 用裸字符串全局 replace 改 OOXML。
2. 不查锚点原子性就填占位符。
3. 用不唯一的定位符插入内容（同一段文字在文档里出现多次）。
4. 改完不回读就说「已完成」。
5. 改节、页眉页脚、编号关系这类图结构时不回读核对。
6. 套模板时把 `word/styles.xml` 换掉，却没检查正文引用的 styleId 是否都还在。
7. 依赖本机没有的渲染／转换／后端命令。
8. 假装做过渲染验收。
