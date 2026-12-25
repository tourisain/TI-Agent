# TI Agent

<div align="center">

![TI Agent](docs/images/banner.png)

**A local-first desktop AI agent and study workbench for students**

[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-2F6FEB?style=flat-square)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows-0078D4?style=flat-square&logo=windows&logoColor=white)](#download-and-install)
[![Website](https://img.shields.io/badge/Website-tiagent.net-1F2328?style=flat-square&logo=googlechrome&logoColor=white)](https://tiagent.net)
[![Issues](https://img.shields.io/github/issues/tourisain/TI-Agent?style=flat-square)](https://github.com/tourisain/TI-Agent/issues)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat-square)](CONTRIBUTING.md)

[简体中文](README.md) | **English**

_The world keeps changing. TI Agent stays with you._

</div>

---

> [!IMPORTANT]
> By downloading, installing, or using TI Agent, you acknowledge that you have read and agree to the [Terms of Use](docs/terms.md) and [Privacy Policy](docs/privacy.md).
> If you disagree with parts of them, you can skip the corresponding service configuration and credentials and keep using the remaining features. If you disagree with all of them, please stop using the software and uninstall it.
>
> Demo and downloads: [tiagent.net](https://tiagent.net).

TI Agent is a local-first desktop agent workbench.

Its core is built on Pi, and all capabilities run locally. Credentials are encrypted with the system keychain and stored on your machine; all other data stays local and is not uploaded to any server.

![Features](docs/images/features.png)

## Features

**Every sidebar entry can be hidden in Settings › General › Navigation.**

### Local information management

- **Timetable & calendar**: paste timetable text or select a screenshot to generate a timetable (model recognition when a model is configured, local rule parser otherwise); the month view supports drag-to-create events and two-way sync with TODOs
- **Global search**: search across projects, sessions, notes, and settings
- **TODO**: completion reminders and calendar sync, with month and list views

### Agent capabilities

TI Agent is a general-purpose agent with extra focus on coding. It can import third-party skills and connect to MCP servers. Built-in campus skills expose timetable and course-material context.

- Custom `web_search` providers (DeepSeek, Brave, Google, or a custom endpoint; off by default, bring your own API key) and a free `web_fetch` tool (on by default, limited to public HTTP/HTTPS ports 80/443; private and loopback addresses are rejected).
- Connect directly to **local inference services** (llama.cpp llama-server, Ollama, vLLM, LM Studio) by pointing the API base URL at `127.0.0.1`, with no API key. Model routing policies (manual / local-first / cloud-first) automatically fall back to the next healthy endpoint and tell you when they switch.
- Local voice input: configure a transcription endpoint (whisper-server or any OpenAI-compatible transcription service) in Settings › General › Voice and your recordings are transcribed on your own machine.
- Optional semantic code search via a local embedding endpoint configured in Settings › Model providers.
- Expose TI Agent to other local agents: enable "Offer local MCP server" in Settings › MCP Server (localhost only, token required, off by default).
- Offline mode (Settings › General): the agent only uses local inference; web search, web fetch, browser automation, and update checks are disabled.
- Resource visibility (Settings › General › Local resources) and bounded caches/backups.
- Evaluation datasets can be generated from your own commit history with `pnpm eval:history` / `pnpm eval:history:run`.
- Long sessions: stale tool results are replaced by placeholders with recovery hints; the session log itself is untouched.
- Security scan for third-party skills and MCP servers before loading; prompt injection, download-and-execute, and local-secret exfiltration attempts are blocked with a visible reason.
- Hard boundaries for file and command tools: browser credentials, the Windows Credential Store, and TI Agent's own model keys are never accessible (except in unrestricted mode); protocol-less network targets such as `ping 169.254.169.254` are still classified as public addresses.
- Prompt caching for endpoints that accept Anthropic-style `cache_control` (off by default).
- Pi Packages ecosystem compatibility: install extensions, skills, and prompt templates from npm, git, or local directories. Extensions run with the same privileges as TI Agent — only install trusted packages.
- **Remote projects**: register a directory on a remote server over SSH. TI Agent uploads a small helper runtime to keep a stable channel, executes file operations and commands on the server, syncs directory changes into the file tree, and supports in-app preview and download.

### Workbench

- **Markdown notes**: instant rendering and editing of `.md` files, including math and Mermaid diagrams
- **File editing**: any text file can be opened and edited (including `.env`, `Makefile`, extensionless logs), detected by content rather than extension; files over 1 MB are read-only preview
- **Built-in terminal**: open a terminal inside the app (Git Bash, or SSH for remote projects) starting in the project directory

## Architecture

![Architecture](docs/images/architecture.svg)

- **Layered locally**: the React renderer talks to the main process only through the limited API exposed by preload; the main process owns files, SQLite, model providers, tool execution, remote projects, and updates.
- **Data stays local**: database, session JSONL, workspace files, and credentials encrypted with the system keychain all live on the user's device.
- **Explicit network boundaries**: model services, search services, campus services, SSH hosts, and the update/notification service (tiagent.net) are contacted only when the corresponding feature is used. The app contains no usage analytics or crash reporting.

## Tech stack

![Electron](https://img.shields.io/badge/Electron-v44-47848F?style=for-the-badge&logo=electron&logoColor=white&labelColor=1F2328)
![React](https://img.shields.io/badge/React-v19-087EA4?style=for-the-badge&logo=react&logoColor=white&labelColor=1F2328)
![TypeScript](https://img.shields.io/badge/TypeScript-v7-3178C6?style=for-the-badge&logo=typescript&logoColor=white&labelColor=1F2328)
![Vite](https://img.shields.io/badge/Vite-v8-646CFF?style=for-the-badge&logo=vite&logoColor=white&labelColor=1F2328)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white&labelColor=1F2328)
![Pi](https://img.shields.io/badge/Pi-v1.1-1E293B?style=for-the-badge&logoColor=white&labelColor=1F2328)
![Go](https://img.shields.io/badge/Go-v1.22-00ADD8?style=for-the-badge&logo=go&logoColor=white&labelColor=1F2328)

## Download and install

Download the Windows installer from [tiagent.net](https://tiagent.net). TI Agent supports in-app updates. The installer is currently unsigned, so Windows SmartScreen may warn you; choose "More info → Run anyway" and make sure you downloaded it from the official website.

## Development

Use the Node.js version in [`.node-version`](.node-version) and the pnpm version declared in [`package.json`](package.json) `packageManager` (see `engines` for the supported range; on Windows you can run `. ./scripts/use-local-tools.ps1` to use the pinned versions vendored in the repository):

```sh
pnpm install
pnpm dev
```

| Command             | Purpose                                                                |
| ------------------- | ---------------------------------------------------------------------- |
| `pnpm dev`          | Start the dev server and window, watching main/preload changes         |
| `pnpm build`        | Typecheck and build main/preload/worker/renderer for production        |
| `pnpm test`         | Vitest unit tests                                                      |
| `pnpm check`        | Format, lint, i18n, build, and test checks                             |
| `pnpm smoke`        | Electron smoke test for SQLite, React rendering, and preload isolation |
| `pnpm package:dist` | Build the Windows installer                                            |

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for environment setup, smoke tests, code conventions, and release procedures. Most project documentation is written in Chinese.

## Project structure

| Path                         | Purpose                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| `src/main/`                  | Electron main process: agent runtime, providers, tools/permissions, DB, workspace, remotes |
| `src/preload/`               | Preload scripts exposing limited IPC APIs to the renderer                                  |
| `src/renderer/`              | React 19 renderer UI                                                                       |
| `src/shared/`                | Shared types, utilities, and localization strings                                          |
| `helper/`                    | Remote project helper runtime (Go)                                                         |
| `vendor/`                    | Bundled third-party components and their license texts                                     |
| `scripts/`                   | Development, build, packaging, and release scripts                                         |
| `assets/`, `build/`, `docs/` | Icons/fonts, installer resources, documentation and introduction images                    |
| `sandbox-launcher/`, `eval/` | Sandbox launcher and evaluation code                                                       |

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md) before contributing. For security issues, do not open a public issue — use [GitHub Security Advisories](https://github.com/tourisain/TI-Agent/security/advisories/new) or email `tourisain@163.com`.

## Documentation

| Document                                    | Contents                                            | Audience            |
| ------------------------------------------- | --------------------------------------------------- | ------------------- |
| [PRODUCT.md](docs/PRODUCT.md)               | Positioning, feature map, permission model, roadmap | Users, contributors |
| [DEVELOPMENT.md](docs/DEVELOPMENT.md)       | Architecture, subsystem conventions, build/release  | Contributors        |
| [terms.md](docs/terms.md)                   | Terms of use                                        | Users               |
| [privacy.md](docs/privacy.md)               | Where data lives and what leaves the device         | Users               |
| [CHANGELOG.md](CHANGELOG.md)                | Release notes by version                            | Developers          |
| [what-we-not-do.md](docs/what-we-not-do.md) | Explicit non-goals                                  | Developers          |
| [update-publish.md](docs/update-publish.md) | Update artifacts and publishing steps               | Developers          |
| [SECURITY.md](SECURITY.md)                  | Vulnerability reporting and security boundaries     | Users, contributors |
| [CONTRIBUTING.md](CONTRIBUTING.md)          | How to contribute                                   | Contributors        |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)    | Community guidelines                                | Everyone            |

## Author

| Role       | Contact           |
| ---------- | ----------------- |
| Maintainer | tourisain@163.com |

## License

This project is licensed under [GPL-3.0-or-later](LICENSE), Copyright (C) 2026 tourisain. You may use, study, modify, and distribute this software under that license; distributions of the software or derivative works must retain copyright and license notices, provide corresponding source code, and use the same license. See [LICENSE](LICENSE) for the full text.

Third-party components bundled with the app (OpenSSH, ripgrep, fd, KaTeX, Apache ECharts, Monaco Editor, PDF.js, etc.) remain under their own licenses, whose texts are included with distribution.

## Acknowledgements

- [Pi Coding Agent](https://github.com/badlogic/pi-mono) (`@earendil-works/pi-*`): the agent core
- [Dela](https://github.com/Chang-Yo/Dela) (ChangYo, GPL-3.0): the early open-source foundation of TI Agent
- All bundled open-source components and their authors, and community contributors
