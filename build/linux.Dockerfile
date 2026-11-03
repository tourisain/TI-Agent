# 在 Linux 容器里出 Linux 包（给评测容器用：Harbor 的容器是 Linux）。
#
# 为什么有它：产品只出 Windows/macOS 包（见 docs/what-we-not-do.md），但无头模式
# 要在评测容器里跑 —— 那就得有一个 Linux 产物。
#
# 这份 Dockerfile **未在本机验证过**（构建它的机器没有容器运行时）。它按仓库现有的
# 出包流程写：装依赖 → 准备搜索工具 → 构建 → electron-builder 出 Linux 目标。
#
# 用法（需要能访问 npm 与 Electron 镜像）：
#   docker build -f build/linux.Dockerfile -t ti-agent-linux .
#   docker run --rm -v "$PWD/dist-linux:/app/dist" ti-agent-linux
#
# 搜索工具的 SHA256 用构建参数传进来：先把官方发布物下载一次、核对哈希，
# 再把值填进 vendor/bin/README.md 的 Linux 表格并在这里传同样的值。
# 留空表示不校验（只在本机试验时用，别拿去发版）。

FROM node:24-bookworm

# Electron 的运行库与 AppImage 打包工具。
RUN apt-get update && apt-get install -y --no-install-recommends \
      libasound2 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 \
      libcairo2 libcups2 libdbus-1-3 libdrm2 libgbm1 libglib2.0-0 \
      libgtk-3-0 libnotify4 libnss3 libpango-1.0-0 libsecret-1-0 \
      libx11-xcb1 libxcomposite1 libxdamage1 libxfixes3 libxkbcommon0 \
      libxrandr2 xdg-utils fuse3 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY . /app

# pnpm 版本由 package.json 的 packageManager 固定。
RUN corepack enable && corepack prepare pnpm@12.3.4 --activate

# Electron 本体与构建工具走国内镜像（与 scripts/builder-env.ts 同一套）。
ENV ELECTRON_MIRROR=https://registry.npmmirror.com/-/binary/electron/
ENV ELECTRON_BUILDER_BINARIES_MIRROR=https://registry.npmmirror.com/-/binary/electron-builder-binaries/

# 内核的 grep / find 要 spawn 外部的 rg / fd：Pi 自己的兜底是去 GitHub 直连下载，
# 容器里大概率失败，所以随包带上。版本与来源见 vendor/bin/README.md。
ARG RG_VERSION=15.2.0
ARG FD_VERSION=10.5.0
ARG RG_SHA256=
ARG FD_SHA256=
RUN set -eux; \
    mkdir -p vendor/bin/linux-amd64; \
    cd /tmp; \
    curl -fsSL -o rg.tar.gz "https://github.com/BurntSushi/ripgrep/releases/download/${RG_VERSION}/ripgrep-${RG_VERSION}-x86_64-unknown-linux-musl.tar.gz"; \
    curl -fsSL -o fd.tar.gz "https://github.com/sharkdp/fd/releases/download/v${FD_VERSION}/fd-v${FD_VERSION}-x86_64-unknown-linux-musl.tar.gz"; \
    if [ -n "${RG_SHA256}" ]; then echo "${RG_SHA256}  rg.tar.gz" | sha256sum -c -; fi; \
    if [ -n "${FD_SHA256}" ]; then echo "${FD_SHA256}  fd.tar.gz" | sha256sum -c -; fi; \
    tar -xzf rg.tar.gz --strip-components=1 "ripgrep-${RG_VERSION}-x86_64-unknown-linux-musl/rg"; \
    tar -xzf fd.tar.gz --strip-components=1 "fd-v${FD_VERSION}-x86_64-unknown-linux-musl/fd"; \
    install -m 0755 rg /app/vendor/bin/linux-amd64/rg; \
    install -m 0755 fd /app/vendor/bin/linux-amd64/fd

RUN pnpm install --frozen-lockfile
RUN pnpm build

# 产物落在 dist/（AppImage 与 tar.gz）。
RUN pnpm exec electron-builder --linux AppImage tar.gz --config.directories.output=dist
