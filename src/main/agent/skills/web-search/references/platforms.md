# 平台路由与后端命令

TI Agent 自带的联网能力只有 `web_search`、`web_fetch` 与 `bash`（可在其中跑 `curl`）。其余后端都是**用户自己装的 CLI**，TI Agent 不替用户安装。命令跑不通时先查「需要先装什么」一栏，别直接判定平台不可用。

## 路由总表

| 用户想要                                        | 首选                                                | 需要先装 / 先配置                                               |
| ----------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------- |
| 通用网页、新闻、技术文章                        | `web_search` + `web_fetch`                          | 无（`web_search` 需用户在「设置 › 内置能力 › 网络」配好并启用） |
| 网页正文（`web_fetch` 403 / 超时 / 靠 JS 渲染） | `curl https://r.jina.ai/<URL>`                      | 无                                                              |
| GitHub 仓库 / 代码搜索                          | `gh search repos`、`gh search code`                 | `gh` 未安装则不可用；`gh` 需 `gh auth login`                    |
| 中文技术社区（V2EX）                            | `curl` 公开 JSON 接口                               | 无                                                              |
| YouTube 字幕                                    | `yt-dlp --write-sub --skip-download`                | `yt-dlp` 未安装则不可用                                         |
| B 站搜索 / 详情 / 字幕                          | `bili`（bili-cli）                                  | `bili` 未安装则不可用；B 站不要用 yt-dlp（风控 412）            |
| Twitter/X、Reddit、小红书                       | `opencli` / `twitter` / `rdt-cli` 这类登录态 CLI    | 对应 CLI 未安装或没有登录态，则不可用                           |
| 招聘 / 职位                                     | `mcporter call 'linkedin-scraper.search_jobs(...)'` | `mcporter` 未安装则不可用；还需 linkedin-scraper 与登录态       |
| 语义 / 深度检索                                 | `mcporter call 'exa.web_search_exa(...)'`           | `mcporter` 未安装、Exa API key 未配置，则不可用                 |

## 通用网页正文（现成可用）

`web_fetch`（首选）：参数 `url`（必填）、`offset`（可选）。正文超长时返回 `nextOffset`，带上它再调一次继续读。只允许 http / https 与 80、443 端口；域名解析出的地址必须全是公网 IP，每一跳重定向都重新判定——命中限制会明确报错，不是「网页为空」。PDF 返回 `document` 临时任务，按 document-reading 技能解析（用返回的 python / script / input / output），读完用 `document.jobId` 调 `ti release_document`；超 128 MiB 会明确失败。它不执行网页里的 JavaScript，靠 JS 渲染的站点会返回空壳。
`r.jina.ai` 备选（现成可用，不用装任何东西）：

```bash
curl -s "https://r.jina.ai/https://example.com/article"
```

输出是整理过的 Markdown，适合正文靠 JS 渲染、或目标站点对 TI Agent 的 UA 不友好时。只读档会拦 `curl -o/--output`，让结果打到标准输出。中文社区公开 JSON 接口（现成可用，无需鉴权）：

```bash
curl -s "https://www.v2ex.com/api/topics/hot.json" -H "User-Agent: Mozilla/5.0"
curl -s "https://www.v2ex.com/api/topics/show.json?node_name=python&page=1"
curl -s "https://www.v2ex.com/api/topics/show.json?id=<TOPIC_ID>"
curl -s "https://www.v2ex.com/api/replies/show.json?topic_id=<TOPIC_ID>&page=1"
```

## GitHub（`gh` 未安装则不可用）

```bash
gh search repos "关键词" --sort stars --limit 10
gh search code "关键词" --language python
gh repo view owner/repo
gh issue list -R owner/repo --state open
```

**需要先装 GitHub CLI 并 `gh auth login`**，否则命令不存在或报未认证；不要反复重试。没装 `gh` 时的退路（现成可用）：`web_fetch` 仓库页或 README 原文，或公开接口 `https://api.github.com/search/repositories?q=<关键词>`（有速率限制）。代码级搜索需要登录态。

## YouTube 字幕（`yt-dlp` 未安装则不可用）

```bash
yt-dlp --write-sub --write-auto-sub --sub-lang "zh-Hans,zh,en" --skip-download -o "<输出目录>/%(id)s" "<视频URL>"
```

**需要先装 yt-dlp**，否则该能力不可用。下载的是 `.vtt` 字幕文件，读完删掉；自动字幕可能有重复行。**这条命令只用于 YouTube**：B 站风控会直接 412 拦截 yt-dlp。视频没有字幕时没有免费本地方案（转写要额外模型与密钥），如实说明。

## B 站（`bili` 未安装则不可用）

```bash
bili search "关键词" --type video -n 5
bili video BVxxx
bili hot -n 10
```

**需要先装 bili-cli**（`pipx install bilibili-cli`），只读场景无需登录。字幕通常拿不到：`opencli bilibili subtitle BVxxx` 需要**先装 opencli** 并在 Chrome 里登录 B 站；两条都不满足时只能搜到标题与播放数据。

## 登录态平台（CLI 未安装或无登录态则不可用）

| 平台      | 命令                                          | 需要先装 / 先配置                                                                                                                                                               |
| --------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Twitter/X | `twitter search "关键词" -n 10`               | 先装 twitter-cli 并配置 `TWITTER_AUTH_TOKEN` + `TWITTER_CT0` 登录态；未装或无登录态则不可用。搜索端点常变，失败就换 `opencli twitter search`（需先装 opencli 并在 Chrome 登录） |
| Reddit    | `opencli reddit search "关键词" -f yaml`      | 先装 opencli 并在 Chrome 登录 reddit.com；未装或无登录态则不可用。`rdt search "关键词" --limit 10`（rdt-cli）需要先装该 CLI 并先 `rdt login`；匿名 `.json` 端点已被封           |
| 小红书    | `opencli xiaohongshu search "关键词" -f yaml` | 先装 opencli 并在 Chrome 登录小红书；未装或无登录态则不可用。读单篇要带搜索结果里的完整 URL（含 `xsec_token`），裸 note_id 读不到                                               |

## 招聘 / 职位

```bash
mcporter call 'linkedin-scraper.search_jobs(keyword: "software engineer", limit: 10)'
mcporter call 'linkedin-scraper.get_company_profile(linkedin_url: "https://linkedin.com/company/xxx")'
```

**需要先装 mcporter 并配置好 linkedin-scraper 这个 MCP 服务**，还需要有效登录态；任何一环缺失都不可用。退路（现成可用）：`web_search` 找公司官网招聘页再 `web_fetch` 取职位列表。

## 语义 / 深度检索

```bash
mcporter call 'exa.web_search_exa(query: "query", numResults: 5)'
mcporter call 'exa.get_code_context_exa(query: "code question", tokensNum: 3000)'
```

**需要先装 mcporter 并配置好 Exa API key**，否则不可用。想不装 mcporter 就拿到同类能力：让用户在「设置 › MCP Server」加 Exa / Tavily 的 MCP 服务器（见 mcp.md）。
