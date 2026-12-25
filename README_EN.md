# TI Agent

<div align="center">

![TI Agent banner](docs/images/banner.png)

**A local-first desktop AI agent and workspace**

[![CI](https://github.com/tourisain/TI-Agent/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tourisain/TI-Agent/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/tourisain/TI-Agent?style=flat-square)](https://github.com/tourisain/TI-Agent/releases)
[![License](https://img.shields.io/badge/license-PolyForm_Noncommercial_1.0.0-3b82f6?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D4?style=flat-square&logo=windows&logoColor=white)](#download-and-install)
[![Website](https://img.shields.io/badge/website-tiagent.net-38bdf8?style=flat-square)](https://tiagent.net)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-22c55e?style=flat-square)](CONTRIBUTING.md)

[简体中文](README.md) | **English**

</div>

## Overview

TI Agent is a local-first desktop AI agent and workspace for study, coding, and everyday knowledge work. It brings chat, code editing, a terminal, files, and study tasks into one desktop app, with data and credentials stored on your machine by default.

- **Local-first**: SQLite, session logs, workspace files, and encrypted credentials stay on your device; no account system, remote database, or usage analytics.
- **Model freedom**: connect any OpenAI-compatible service, or local inference servers such as Ollama, llama.cpp, vLLM, and LM Studio.
- **Coding and extensibility**: built on the Pi Agent runtime with planning, subagents, checkpoints, code search, Skills, MCP, and Pi Packages.
- **Source-available**: licensed under PolyForm Noncommercial 1.0.0 for noncommercial use; commercial use requires a separate license.

> [!NOTE]
> By downloading, installing, or using TI Agent, you acknowledge that you have read and agree to the [Terms of Use](docs/terms.md) and [Privacy Policy](docs/privacy.md). Official downloads and updates are available at [tiagent.net](https://tiagent.net).

## Contents

- [Overview](#overview)
- [Features](#features)
- [Preview](#preview)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

## Features

![Feature overview](docs/images/features.png)

- **Agent core**: Pi Coding Agent runtime with planning, subagents, checkpoints, project memory, code search, and semantic recall; 256K / 512K context budgets.
- **Model access**: multiple providers, manual / local-first / cloud-first routing with automatic fallback, offline mode, thinking levels, and prompt caching.
- **Extensibility**: built-in and third-party Skills, MCP client and local MCP server, Pi Packages, and security scanning before loading.
- **Workbench**: tabs and split panes, Markdown notes, arbitrary text file editing, multi-format previews, and a built-in terminal (Git Bash / SSH).
- **Remote projects**: register remote directories over SSH; a helper runtime maintains a stable channel while file operations, commands, and directory changes sync in real time.
- **Study and productivity**: timetable import, calendar, TODO, global search, scheduled tasks, notification center, and Obsidian vaults.
- **Multimodal input**: voice input with local transcription, region screenshots with annotation, live screen view, built-in browser, and migration from other agents.
- **Security and privacy**: OS keychain encryption, four permission tiers, execution audit and rollback, network boundaries, and a never-touch list.

See [Features](docs/FEATURES.md) for the full feature list and settings paths (documentation is primarily in Chinese).

## Preview

![Workbench preview](docs/images/workbench.png)

> UI illustration; the actual interface may differ in the latest release.

## Architecture

![Architecture](docs/images/architecture.svg)

- **Local layers**: the React renderer only talks to the main process through the limited API exposed by preload; the main process owns the agent runtime, tool execution, database, workspace, and remote projects.
- **Data stays local**: SQLite, session JSONL, workspace files, and credentials encrypted with the OS keychain stay on the user's device.
- **Explicit network boundaries**: model services, web capabilities, SSH hosts, and the update/notification service are contacted only when the corresponding feature is used; no telemetry.

See [Architecture](docs/ARCHITECTURE.md) for details (Chinese).

## Tech stack

![Electron](https://img.shields.io/badge/Electron-v44-47848F?style=for-the-badge&logo=electron&logoColor=white&labelColor=1F2328)
![React](https://img.shields.io/badge/React-v19-087EA4?style=for-the-badge&logo=react&logoColor=white&labelColor=1F2328)
![TypeScript](https://img.shields.io/badge/TypeScript-v7-3178C6?style=for-the-badge&logo=typescript&logoColor=white&labelColor=1F2328)
![Vite](https://img.shields.io/badge/Vite-v8-646CFF?style=for-the-badge&logo=vite&logoColor=white&labelColor=1F2328)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white&labelColor=1F2328)
![Pi](https://img.shields.io/badge/Pi-v1.10-1E293B?style=for-the-badge&logoColor=white&labelColor=1F2328)
![Go](https://img.shields.io/badge/Go-v1.22-00ADD8?style=for-the-badge&logo=go&logoColor=white&labelColor=1F2328)

## Getting started

### Download and install

Download the Windows installer from [tiagent.net](https://tiagent.net); in-app updates are supported. The installer is currently unsigned, so Windows SmartScreen may warn you. Choose "More info → Run anyway" and make sure the file comes from the official website.

### Run from source

Requires Windows 10/11 x64, Git Bash, Node.js from [`.node-version`](.node-version), and pnpm from [`package.json`](package.json) `packageManager`. On Windows, run `. ./scripts/use-local-tools.ps1` to use the versions vendored in the repository:

```sh
pnpm install
pnpm dev
```

| Command             | Purpose                                                          |
| ------------------- | ---------------------------------------------------------------- |
| `pnpm dev`          | Start the dev server and window, watching main/preload changes   |
| `pnpm build`        | Typecheck and build main/preload/worker/renderer entries         |
| `pnpm test`         | Vitest unit tests                                                |
| `pnpm check`        | Format, lint, i18n, build, and tests                             |
| `pnpm smoke`        | Electron smoke test for SQLite, rendering, and preload isolation |
| `pnpm package:dist` | Build the Windows installer                                      |

See [Development](docs/DEVELOPMENT.md) for environment setup, conventions, and release procedures (Chinese).

## Project structure

| Path                         | Purpose                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| `src/main/`                  | Electron main process: agent runtime, providers, tools/permissions, DB, workspace, remotes |
| `src/preload/`               | Preload scripts exposing limited IPC APIs to the renderer                                  |
| `src/renderer/`              | React 19 renderer UI                                                                       |
| `src/shared/`                | Shared types, utilities, and localization strings                                          |
| `helper/`                    | Remote project helper runtime (Go)                                                         |
| `vendor/`                    | Bundled third-party components and license texts                                           |
| `scripts/`                   | Development, build, packaging, and release scripts                                         |
| `assets/`, `build/`, `docs/` | Icons and fonts, installer resources, documentation and images                             |
| `sandbox-launcher/`, `eval/` | Sandbox launcher and evaluation code                                                       |

## Documentation

Full documentation index: [docs/README.md](docs/README.md) (primarily in Chinese).

| Document                                                                      | Contents                                            |
| ----------------------------------------------------------------------------- | --------------------------------------------------- |
| [PRODUCT.md](docs/PRODUCT.md)                                                 | Positioning, feature map, permission model, roadmap |
| [FEATURES.md](docs/FEATURES.md)                                               | Complete feature list and settings paths            |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md)                                       | Layers, agent runtime, and data boundaries          |
| [DEVELOPMENT.md](docs/DEVELOPMENT.md)                                         | Development conventions, build and release          |
| [terms.md](docs/terms.md) · [privacy.md](docs/privacy.md)                     | Terms of use and privacy policy                     |
| [CHANGELOG.md](CHANGELOG.md)                                                  | Release notes by version                            |
| [update-publish.md](docs/update-publish.md)                                   | Update artifacts and publishing steps               |
| [what-we-not-do.md](docs/what-we-not-do.md)                                   | Explicit non-goals                                  |
| [CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Contributing and community guidelines               |
| [SECURITY.md](SECURITY.md) · [SUPPORT.md](SUPPORT.md)                         | Vulnerability reporting and support                 |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)                              | Upstream projects, bundled components, and licenses |

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) first, and search existing issues before opening a new one. Report security issues privately as described in [SECURITY.md](SECURITY.md).

## Security

Please do not disclose security vulnerabilities in public issues, discussions, or pull requests. Report them privately through [GitHub Security Advisories](https://github.com/tourisain/TI-Agent/security/advisories/new) or email `tourisain@163.com`. See [SECURITY.md](SECURITY.md) for details.

## License

Licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE), Copyright (C) 2026 tourisain.

- Personal study, research, experimentation, and use by educational institutions, nonprofit organizations, and similar noncommercial entities are permitted under the license.
- Distributions of the software or modified versions must include the license terms and the Required Notice.
- Commercial use is not permitted under this license and requires a separate written license from the maintainer (contact `tourisain@163.com`).

Third-party components and early upstream attribution are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Acknowledgements

- [Pi Coding Agent](https://github.com/badlogic/pi-mono) (`@earendil-works/pi-*`, MIT): the agent runtime core.
- All bundled open-source components, dependencies, their authors, and community contributors. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for full attribution and licenses.
