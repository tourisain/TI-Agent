---
name: pptx
description: 编辑与审计 PowerPoint：按内容新建幻灯片、保留格式地改已有 PPT、导出内嵌图片、审计主题与版式。要通读 PPT 正文用 document-reading 技能。
---

# PPTX 演示文稿

处理 `.pptx` 文件：读取、生成、编辑。生成与编辑一律用 **python-pptx**，检查用本技能自带的脚本。

本技能不引入任何 npm / pip 依赖，也不依赖 Node 侧的 PPT 库。

## 适用范围

- 读取幻灯片文字、表格、演讲者备注
- 在现有演示文稿里搜索关键词
- 导出内嵌图片
- 审计主题、母版、版式、字体、颜色、超链接、内嵌对象与安全元数据
- 按内容新建一份演示文稿
- 模仿现有演示文稿的视觉风格，填入新内容
- 保留版式与格式地编辑已有 PPTX 或模板

不适用：幻灯片截图渲染、PPT→PDF 预览、版式效果的自动验收（本机没有 LibreOffice，见下）。

## 在 TI Agent 里怎么用

> **1. 依赖文档组件，未安装则本技能不可用。**
> 本技能的 Python 脚本跑在 TI Agent 随包的文档组件解释器上，组件由用户在「设置 › Skills」里安装。
> **不要自行 `pip install`，不要升级或替换解释器，也不要改组件里的包。**
> 组件没装好时，让用户回到「设置 › Skills」安装完成再继续，不要绕开它另找 Python 环境。
>
> **2. 解释器路径不要写死，先用 `ti` 命令取。**
> 每个脚本先取一次路径，命令会返回 `python` 与 `script` 两个绝对路径：
>
> ```bash
> ti skill_script '{"skill":"pptx","script":"scripts/extract_pptx.py"}'
> ```
>
> 然后用返回的两个绝对路径调用，路径各自加引号：
>
> ```bash
> "<python>" "<script>" 目标文件.pptx
> ```
>
> 脚本把中文按 stdout 编码输出。TI Agent 已把子进程的 Python 输出固定成 UTF-8；
> 若输出仍出现乱码，在命令前加 `PYTHONIOENCODING=utf-8` 再试。
>
> 写自己的 python-pptx 脚本时，同样先用 `ti skill_script` 取 `<python>`，再用它执行你的脚本。
>
> **3. 和 document-reading 的分工。**
> 要的是「这份 PPT 里写了什么」——连续的正文与表格 —— 用 document-reading 技能（它把整份文件读成一份 Markdown）。
> 要的是「这份 PPT 是什么结构」——每页的元素、主题与版式、母版、批注、演讲者备注 —— 或者要改这份 PPT，用本技能：它按页给结构化数据，改动也由它写回。
> 两个技能用的是同一套 Python（文档组件自带），不冲突；别把同一份文件在两边来回倒腾。
>
> **4. 本机没有 LibreOffice，不要尝试截图或导出 PDF。**
> 幻灯片截图、PPT→PDF 预览、渲染验收在本机都不可用，**不要**去装转换器、也不要编造预览步骤。
> 需要确认视觉效果时，把文件交给用户在 PowerPoint 里打开；同时用「QA 门禁」里的回读把能自动核对的项全部核掉。

## 路线选择

| 需求                                       | 走哪条路                                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| 读文字 / 表格 / 备注 / 搜索现有 PPT        | `scripts/extract_pptx.py`                                                                |
| 导出内嵌图片                               | `scripts/extract_images.py`                                                              |
| 看评审批注                                 | `scripts/extract_comments.py`                                                            |
| 查主题、母版、字体、颜色、超链接、内嵌对象 | `scripts/audit_pptx.py`                                                                  |
| 给了源 PPT，要求保留版式和格式地改         | 「编辑已有 PPTX」+ `references/editing.md`                                               |
| 给了参考 PPT 只用来仿风格，内容全新        | 「生成新演示文稿」，先 `audit_pptx.py --sections themes,masters,shapes` 取模板配色和字体 |
| 没有源文件，或用户接受全新文件             | 「生成新演示文稿」                                                                       |

用户说「改一下」但没给源文件时，按「生成新演示文稿」处理，并明确说明这个假设。

## 检查命令

先取路径，再调用。下面每个 `<python>` / `<script>` 都来自对应的 `ti skill_script` 返回值：

```bash
ti skill_script '{"skill":"pptx","script":"scripts/extract_pptx.py"}'
ti skill_script '{"skill":"pptx","script":"scripts/extract_images.py"}'
ti skill_script '{"skill":"pptx","script":"scripts/extract_comments.py"}'
ti skill_script '{"skill":"pptx","script":"scripts/audit_pptx.py"}'
```

### extract_pptx.py — 文字、表格、备注、搜索

```bash
"<python>" "<script>" deck.pptx                     # 全部幻灯片的文字和表格
"<python>" "<script>" deck.pptx --notes             # 附带演讲者备注
"<python>" "<script>" deck.pptx --slides 1,3,5      # 只看这几页
"<python>" "<script>" deck.pptx --range 2-4         # 只看 2-4 页
"<python>" "<script>" deck.pptx --search "预算"      # 只打印命中的行
"<python>" "<script>" deck.pptx --search "20\d{2}" --regex --ignore-case
```

`--slides` 与 `--range` 互斥；`--regex` 必须配合 `--search`；`--ignore-case` 忽略大小写。页码从 1 开始，超出总页数会直接报错。

### extract_images.py — 内嵌图片

```bash
"<python>" "<script>" deck.pptx --list-only                # 只列清单，不落盘
"<python>" "<script>" deck.pptx --output-dir ./images      # 默认 ./extracted_images
"<python>" "<script>" deck.pptx --slides 1,3
```

### extract_comments.py — 评审批注

```bash
"<python>" "<script>" deck.pptx                  # 纯文本
"<python>" "<script>" deck.pptx --format json    # 需要结构化结果时用
"<python>" "<script>" deck.pptx --search "待改" --ignore-case
"<python>" "<script>" deck.pptx --include-empty  # 连没有批注的页一起列出
```

只支持经典批注，不支持 Office 365 的协同批注。

### audit_pptx.py — 格式与元数据审计

```bash
"<python>" "<script>" deck.pptx --format json
"<python>" "<script>" deck.pptx --sections metadata,masters,themes
"<python>" "<script>" deck.pptx --sections shapes --slides 1,3
```

审计段落：

- `metadata` 文档属性
- `masters` 母版、版式，以及各自的实际使用次数
- `themes` 主题配色与字体方案
- `shapes` 每页形状清单（位置用英寸，含文字预览与字体信息）
- `hyperlinks` 链接、动作、悬浮提示
- `embedded` 内嵌文件与 OLE 对象
- `security` MSIP 标签与自定义 XML 部件

默认输出 JSON，后续要程序处理就用 JSON；只有纯人工翻看时才加 `--format text`。

> **注意**：`metadata` 里的 `totalSlides` 和 `presentationFormat` 直接读 `docProps/app.xml`，
> 而 python-pptx 保存时不会刷新这个文件。python-pptx 新建的 deck 会显示 `totalSlides: 0`、
> `presentationFormat: 4:3`——**这是模板残留值，不是真实数据，不要据此判断页数或比例**。
> 页数以 `extract_pptx.py` 回读为准，比例以 `prs.slide_width / prs.slide_height` 为准。

## 生成与编辑（python-pptx）

### 最小骨架

生成路线是**写一个 Python 脚本**（放到工作目录，文件名自取，例如 `build_deck.py`），逐页拼装后 `prs.save()`：

```python
from pptx import Presentation
from pptx.util import Emu, Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE

W, H = 12192000, 6858000        # 16:9 的 EMU 尺寸

prs = Presentation()
prs.slide_width = Emu(W)
prs.slide_height = Emu(H)

# 取「空白」版式：按名字找最稳，模板变了也不会取错。
# 默认模板里它是 slide_layouts[6]；slide_layouts[5] 是 "Title Only"，会留一个空标题占位符。
blank = next(l for l in prs.slide_layouts if l.name == "Blank")
slide = prs.slides.add_slide(blank)

box = slide.shapes.add_textbox(Emu(838200), Emu(838200), Emu(10515600), Emu(1200000))
tf = box.text_frame
tf.word_wrap = True
tf.text = "季度业务回顾"
run = tf.paragraphs[0].runs[0]
run.font.size = Pt(36)
run.font.bold = True
run.font.color.rgb = RGBColor(0x22, 0x22, 0x3B)

prs.save("输出/季度业务回顾.pptx")
```

`prs.save()` **不会自动创建目标目录**，先把目录建好再保存，否则报 `FileNotFoundError`。

### 常用 API

| 用途   | 调用                                                                                |
| ------ | ----------------------------------------------------------------------------------- |
| 文本框 | `slide.shapes.add_textbox(left, top, width, height)`                                |
| 形状   | `slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, left, top, width, height)`     |
| 表格   | `slide.shapes.add_table(rows, cols, left, top, width, height).table`                |
| 图片   | `slide.shapes.add_picture("图片.png", left, top, width, height)`                    |
| 填充   | `shape.fill.solid()` → `shape.fill.fore_color.rgb = RGBColor(...)`                  |
| 描边   | `shape.line.color.rgb = RGBColor(...)`；要去掉描边用 `shape.line.fill.background()` |
| 圆角   | `shape.adjustments[0] = 0.12`（0 ~ 0.5，按短边一半的比例算）                        |
| 文字   | `shape.text_frame.paragraphs[i].runs[j].text`                                       |
| 对齐   | `paragraph.alignment = PP_ALIGN.CENTER`                                             |
| 字号   | `run.font.size = Pt(28)`；加粗 `run.font.bold = True`                               |

形状、表格、图片的 `left / top / width / height` 读回来都是 EMU 整数，可以直接拿来算边界。

### 页面尺寸与坐标（EMU）

python-pptx 的坐标单位是 **EMU**，**1 英寸 = 914400 EMU**。

- 16:9 幻灯片：宽 **12192000 EMU**，高 **6858000 EMU**（即 13.333 英寸 × 7.5 英寸）
- **边界规则**：任何元素都要满足 `left + width <= 12192000` 且 `top + height <= 6858000`，否则会溢出画布或被裁掉
- 常用换算：0.5 英寸 = 457200 EMU，1 英寸 = 914400 EMU，0.4 英寸边距 = 365760 EMU
- 安全边距取 0.4"~0.6"（365760 ~ 548640 EMU）
- 页码放右下角，约 `left=10600000, top=6280000`，高度 400000 EMU 左右
- 非封面页都要有页码

### 中文字体（容易漏）

`run.font.name = "Microsoft YaHei"` 只写 `<a:latin>`，PowerPoint 渲染汉字时读的是 `<a:ea>`，所以中文实际会掉回主题的东亚字体。要让汉字真的用上雅黑，得自己补 `<a:ea>`：

```python
from pptx.oxml.ns import qn
from pptx.oxml import parse_xml

def set_font(run, latin="Arial", ea="Microsoft YaHei"):
    run.font.name = latin
    rPr = run._r.get_or_add_rPr()
    node = rPr.find(qn("a:ea"))
    if node is None:
        node = parse_xml(
            '<a:ea xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
            f'typeface="{ea}"/>'
        )
        rPr.insert_element_before(
            node, "a:cs", "a:sym", "a:hlinkClick", "a:hlinkMouseOver", "a:rtl", "a:extLst"
        )
    else:
        node.set("typeface", ea)
```

### 生成时的默认约定

用户没有另外指定、也没有给模板 PPTX 时，按这套来：

- 受众与语气：商务 / 专业
- 版式：16:9（12192000 × 6858000 EMU）
- 中文字体 `Microsoft YaHei`，英文字体 `Arial`
- 配色、字体搭配、风格配方从 `references/design-system.md` 里挑一套
- 每页只承担一个信息点，版式不要每页都一样
- 非封面页都要有页码
- 不做渐变、不做动画
- 输出文件名要能说明内容，别用 `presentation.pptx`
- **所有文字都要写完**，不要留占位文字等着以后填

用户给了模板 PPTX 时，模板实际的配色和字体优先于以上默认值。

### 编辑已有 PPTX

**优先改已有形状里的文字，而不是新建版式**——这样母版、版式和格式都原样保留：

```python
prs = Presentation("源文件.pptx")
slide = prs.slides[0]
for shape in slide.shapes:
    if shape.has_text_frame and shape.text_frame.text.strip() == "旧标题":
        shape.text_frame.paragraphs[0].runs[0].text = "新标题"
prs.save("输出/改好的.pptx")
```

要增删页、复制页、调页序、改结构（母版与版式关系、`sldIdLst` 顺序），走 OOXML 层面的流程，读 `references/editing.md`。

改之前先把源文件复制一份到工作目录再动手，别直接覆盖用户给的文件。

## QA 门禁（阻塞项）

**没有截图渲染可用，所以回读生成文件是唯一的验收手段。** 交付前必须跑完这一节，没跑完不要把文件交出去。

### 回读检查项

```bash
# 1. 全量回读，逐页核对页数和文字
"<python>" "<script>" deck.pptx --notes

# 2. 查占位符残留（xxxx / lorem / ipsum / placeholder）
"<python>" "<script>" deck.pptx --search "xxxx|lorem|ipsum|placeholder" --regex --ignore-case

# 3. 查关键论断是否真的在文件里
"<python>" "<script>" deck.pptx --search "关键结论" --ignore-case
```

逐项核对：

1. **页数**对不对——和提纲一致
2. **每页标题**是不是预期的那句话
3. **正文完整**——关键数字、结论、名称都在，没有被截断
4. **没有占位符残留**——第 2 条命令必须零命中；有命中就是失败，先修再验
5. **页码**——除封面外每页都有
6. **要点顺序**——论点落在对应章节的页上，没有错位
7. **母版语义**（编辑既有 PPT 时）——版式仍是原来的版式，没有被替换成空白版式

### 越界检查

文字和图片看着在画布内，坐标可能已经超出。生成脚本里加一段自检，或单独跑：

```python
W, H = 12192000, 6858000
for i, slide in enumerate(prs.slides, 1):
    for shp in slide.shapes:
        if shp.left is None:
            continue
        if shp.left < 0 or shp.top < 0 or shp.left + shp.width > W or shp.top + shp.height > H:
            print(f"越界 第{i}页 {shp.name} left={shp.left} top={shp.top} "
                  f"w={shp.width} h={shp.height}")
```

有输出就调坐标，改完重新生成。

### 修复循环

1. 生成 → 回读 → 把问题逐条列出来
2. 修 → 重新生成 → 重新回读
3. **至少跑完一轮「修复 + 复验」**再交付；一轮都没修过说明没认真查

### 视觉部分怎么办

版式好不好看、字挤不挤、图歪不歪，脚本查不出来。自动能查的项（页数、文字、残留、越界、页码）查完后，请用户在 PowerPoint 里打开成品确认；**不要**声称已经看过渲染效果。

## 参考文件

按需加载，不要一次全读：

| 文件                                | 什么时候读                                                   |
| ----------------------------------- | ------------------------------------------------------------ |
| `references/design-system.md`       | 配色、字体搭配、圆角与间距配方、风格手册（仿模板时可以跳过） |
| `references/slide-types.md`         | 给每页定版式类型（封面 / 目录 / 分节 / 内容 / 收尾）时       |
| `references/editing.md`             | 保留母版版式地改已有 PPT，含 OOXML 层面的增删页与调序        |
| `references/python-pptx-recipes.md` | 需要针对性的 python-pptx 读写片段时                          |
