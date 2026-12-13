import {
  app,
  autoUpdater as electronAutoUpdater,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  safeStorage,
  shell,
  Tray,
} from 'electron';
import { registerTodoIpc } from './todo';
import { registerBackupIpc } from './backup';
import { registerCacheIpc } from './cache';
import { registerUsageIpc } from './usage';
import { registerConsentIpc } from './consent';
import { join, dirname } from 'node:path';
import { appendFileSync, existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { closeDatabase, getDatabase, SCHEMA_VERSION } from './database';
import { runMigrations } from './migrations';
import { registerTimetableIpc } from './timetable/ipc';
import { registerTasksIpc } from './tasks/ipc';
import { preloadPi, startLiveSessionSweep } from './agent/session';
import { startTaskScheduler, stopTaskScheduler } from './tasks/scheduler';
import { registerMediaIpc } from './media/ipc';
import { attachContextMenu, checkWorkspaceSender } from './ipc';
import type { TrayAction } from '../shared/window';
import { registerPreviewProtocol, registerPreviewScheme } from './workspace/preview';
import { registerWorkspaceIpc } from './workspace/ipc';
import { registerTerminalIpc, locateBash } from './terminal';
import { prependRuntimePath } from './terminal/mingit';
import { closeHelper } from './remotes/helper';
import { closeAllPortTunnels } from './remotes/ports';
import { closeRemoteWatch } from './remotes/watch';
import { closeRemoteOpens } from './remotes/transfer';
import { registerRemoteIpc } from './remotes/ipc';
import { registerSearchIpc } from './search';
import {
  initializeNotifications,
  registerNotificationsIpc,
  refreshNotifications,
} from './notifications';
import {
  analysisWorkerReady,
  analyzeFiles,
  closeAnalysisWorkers,
  closeDomainBridge,
  gcChatMedia,
  hasLiveSessions,
  invalidateSessions,
  refreshProjectTrust,
  loadPi,
  recoverInterruptedSessions,
  registerAgentIpc,
  shutdownSessions,
  subscribeChat,
} from './agent';
import { loadModelCatalog } from './agent/model-capabilities';
import { setMcpServerRunning } from './agent/mcp-server';
import { warmMcpServers } from './agent/mcp';
import {
  currentTaskStatus,
  onTaskStatus,
  startTaskStatusWatch,
  taskStateLabel,
} from './agent/task-status';
import { systemNotifyToast } from './notifications/system';
import { startTaskStrip } from './agent/task-strip';
import { registerScreenRegionIpc } from './agent/screen-region';
import { registerVaultIpc } from './agent/vault';
import { registerProjectMemoryIpc } from './agent/project-memory';
import { registerPromptIpc } from './agent/prompt-optimize';
import { fileArguments, openFilesAsDraft } from './files-open';
import { applyKeepAwake } from './keep-awake';
import { isCorruptionError, offerStartupRecovery } from './recovery';
import { registerRuntimeIpc } from './runtimes';
import { applyPythonEnvironment } from './python';
import {
  applyTheme,
  registerSettingsIpc,
  savedIcon,
  savedLocale,
  savedMcpServerEnabled,
  savedTheme,
  savedZoom,
} from './settings';
import { headlessArgsFrom, headlessMain } from './headless';
import { APP_SHORTCUT_NAME, purgeForeignShortcuts } from './shortcuts';
import { menuLabels } from '../shared/i18n';
import { registerUpdateIpc, reportMissedInstall, startBackgroundUpdateCheck } from './update';

import Database from 'better-sqlite3';
import { spawn as spawnPty } from 'node-pty';

// 数据目录钉死在 %APPDATA%\ti-agent：Electron 默认用「应用名」算 userData，
// 而应用名是 TI Agent（package.json 的 productName）—— 不钉住的话改个名就搬家，
// 用户的会话、设置与凭据全都「不见了」（实测：加 productName 后目录会变成 TI Agent）。
// 必须排在单实例锁之前：锁文件也写在 userData 里。
app.setPath('userData', join(app.getPath('appData'), 'ti-agent'));

// 安装器调用的独立模式：按安装选项写好快捷方式就退出，不起窗口、不进主流程。
// 形如 --install-shortcuts=desktop,taskbar。
const installShortcuts = process.argv
  .find((arg) => arg.startsWith('--install-shortcuts='))
  ?.slice('--install-shortcuts='.length)
  .split(',')
  .filter(Boolean);
// 无头模式：不起窗口、不抢单实例锁（评测会并发跑很多个），跑完按退出码退出。
const headless = process.argv.includes('--headless');
// 无头模式的参数从 --headless 之后取：开发态 argv[1] 是入口脚本路径，
// 打包态才是用户参数，混着取会把脚本路径当成指令的一部分。
const headlessArgs = headless ? headlessArgsFrom(process.argv) : [];
// 版本号：给脚本与评测框架一个不依赖窗口的查询方式。
const showVersion = process.argv.includes('--version');
// 在数据库、窗口和托盘初始化前抢占锁，重复启动只唤起已有实例。
// 写快捷方式的子进程不抢锁：装到已在运行的版本上时也要能写进去。
const hasSingleInstanceLock =
  headless || installShortcuts !== undefined || app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

/** Windows 上应用的身份标识：系统通知、任务栏归并与固定都靠它，与 electron-builder.yml 的 appId 一致。 */
const APP_USER_MODEL_ID = 'net.tiagent.desktop';

// Chromium 默认按滚轮格数瞬时跳变；开启后对滚轮输入做逐帧插值，滚动平滑。
app.commandLine.appendSwitch('enable-smooth-scrolling');
// Electron 界面语言默认 en-US，原生日期/时间控件会渲染成 MM/DD/YYYY AM/PM；
// 应用界面全中文，强制 Chromium locale 一致。
app.commandLine.appendSwitch('lang', 'zh-CN');
// 全局开沙箱：渲染层之外，工具进程也跑在沙箱里（官方安全清单的第一条）。
app.enableSandbox();
registerPreviewScheme();

ipcMain.on('window:minimize', (event) => {
  BrowserWindow.fromWebContents(event.sender)?.minimize();
});

ipcMain.on('window:toggle-maximize', (event) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  if (!window) return;
  if (window.isMaximized()) {
    window.unmaximize();
  } else {
    window.maximize();
  }
});

ipcMain.on('window:close', (event) => {
  BrowserWindow.fromWebContents(event.sender)?.close();
});

ipcMain.on('window:quit', (event) => {
  checkWorkspaceSender(event);
  quitApp();
});

ipcMain.handle('window:get-state', (event) => ({
  maximized: BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false,
}));

/**
 * 兜住的异常要留下现场：打包后的 GUI 进程没有控制台，只写 console 等于全部丢掉。
 * 日志超过 1 MB 就重开头 —— 它给人看现场，不是账本。
 */
function recordCrash(label: string, error: unknown): void {
  console.error(label, error);
  try {
    const file = join(app.getPath('userData'), 'main-error.log');
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
    const text = `[${new Date().toISOString()}] ${label}\n${detail}\n\n`;
    if (existsSync(file) && statSync(file).size > 1024 * 1024) writeFileSync(file, text);
    else appendFileSync(file, text);
  } catch {
    // 记日志本身失败就算了：这是兜底路径，不能再抛。
  }
}

// 主进程里的未捕获异常与未处理的 Promise 拒绝会让整个应用退出（Electron 与 Node 的默认行为）。
// 一次偶发的 IPC 失败就把用户正在写的会话带走，代价比一次报错大得多：兜住、记日志、继续跑。
process.on('uncaughtException', (error) => recordCrash('[main] 未捕获异常', error));
process.on('unhandledRejection', (reason) => recordCrash('[main] 未处理的 Promise 拒绝', reason));

const terminalSmokeTest = process.argv.includes('--terminal-smoke-test');
const smokeTest = process.argv.includes('--smoke-test') || terminalSmokeTest;
let startHidden = process.argv.includes('--hidden');
if (smokeTest && !terminalSmokeTest) {
  const profile = mkdtempSync(join(tmpdir(), 'tiAgent-smoke-'));
  app.setPath('userData', profile);
  app.setPath('documents', profile);
  app.setPath('home', profile);
}
// 通知每分钟刷新一次。
const NOTIFICATION_REFRESH_MS = 60_000;
let notificationTimer: ReturnType<typeof setInterval> | undefined;
let stopUpdateCheck: (() => void) | undefined;
let tray: Tray | undefined;
let mainWindow: BrowserWindow | undefined;
let quitting = false;

// 托盘「退出」与引导条款页的「不同意并退出」共用：置位后 close 处理器不再拦成隐藏。
function quitApp() {
  quitting = true;
  app.quit();
}

electronAutoUpdater.on('before-quit-for-update', () => {
  quitting = true;
});

app.on('second-instance', (_event, argv) => {
  if (mainWindow && !mainWindow.isDestroyed()) showMainWindow(mainWindow);
  // 窗口尚未创建时，正常启动流程会显示它，不另建窗口。
  // 应用已在运行时再「用 TI Agent 打开」一个文件：新路径只在这条分支的 argv 里。
  openFilesAsDraft(argv);
});
if (smokeTest) {
  setTimeout(
    () => {
      console.error('Smoke check timed out');
      app.exit(1);
    },
    terminalSmokeTest ? 60000 : 15000,
  ).unref();
}

// 随包 Python 在中文 Windows 上把 stdout 按 ANSI 代码页（GBK）编码，管道接读会乱码；
// 技能脚本（pptx、docx）的中文输出全靠它。固定成 UTF-8，子进程一律继承。
process.env.PYTHONIOENCODING ??= 'utf-8';

// 注册业务 IPC；数据库在应用就绪后可用。
app
  .whenReady()
  .then(async () => {
    if (!hasSingleInstanceLock) return;
    // 安装器调用：写完快捷方式就退出，不起窗口。
    if (installShortcuts) {
      writeInstallShortcuts(installShortcuts);
      app.exit(0);
      return;
    }
    // 版本号：脚本与评测框架用，不起窗口、不碰数据库。
    if (showVersion) {
      process.stdout.write(`${app.getVersion()}\n`, () => app.exit(0));
      return;
    }
    // Windows 系统通知按 AppUserModelID 识别应用；与 electron-builder.yml 的 appId 一致，
    // 开发运行（未走安装器）也需要显式设置才能弹通知。
    if (process.platform === 'win32') {
      app.setAppUserModelId(APP_USER_MODEL_ID);
      // 任务栏按这个身份认人：别人挂着同一个 ID 的快捷方式会把名字与图标抢走。
      purgeForeignShortcuts(shortcutDirs(), APP_USER_MODEL_ID, APP_SHORTCUT_NAME);
    }
    if (process.platform === 'darwin') {
      const action = (value: TrayAction) => () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        showMainWindow(mainWindow);
        mainWindow.webContents.send('window:tray-action', value);
      };
      const labels = menuLabels(savedLocale());
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: 'TI Agent',
            submenu: [
              { role: 'about' },
              { label: labels.settings, click: action('open-settings') },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
          {
            label: '文件',
            submenu: [
              { label: labels.newChat, click: action('new-chat') },
              { label: labels.newProject, click: action('new-project') },
              // ⌘W 留给可配置的工作台关标签动作，原生菜单不抢同一组合。
              { label: labels.close, click: (_item, window) => window?.close() },
            ],
          },
          { role: 'editMenu', label: labels.edit },
          { label: labels.view, submenu: [{ role: 'togglefullscreen' }] },
          { role: 'windowMenu', label: labels.window },
        ]),
      );
      if (app.isPackaged && !smokeTest) startHidden ||= app.getLoginItemSettings().wasOpenedAtLogin;
    } else Menu.setApplicationMenu(null);
    runMigrations(
      {
        userData: app.getPath('userData'),
        seal: {
          encrypt: (text) => safeStorage.encryptString(text),
          decrypt: (data) => safeStorage.decryptString(data),
        },
      },
      SCHEMA_VERSION,
    );
    getDatabase();
    // 随包 MinGit 与搜索工具（rg/fd）前插 PATH：终端、Agent 的子进程一开始就能用 git/grep/find；
    prependRuntimePath();
    // 内置 Python：装过就把解释器放进 PATH，python 命令与 $TI_AGENT_PYTHON 立刻可用。
    applyPythonEnvironment();
    // 模型目录（models.dev 生成物）：思考强度档位按里面记的真实能力给，装不上也不影响其它功能。
    // 不 await：渲染层挂载后立刻发第一条 IPC（capabilities:needs-setup），在这里等它会让
    // handler 还没注册 —— 慢机器上用户看到的是「能力拓展」错误页而不是应用。
    const modelCatalog = loadModelCatalog();
    // 无头模式：跑一轮就退出（CI、脚本、评测框架用），不进窗口与主流程。
    if (headless) {
      // 无头模式建会话时要用目录算思考档位，这一步得等它。
      await modelCatalog;
      const code = await headlessMain(headlessArgs);
      // 管道里 write 是异步的：直接 exit 会把长输出截断，而退出码还是 0。
      process.stdout.write('', () => app.exit(code));
      return;
    }
    registerPreviewProtocol();
    applyTheme(savedTheme());
    if (process.platform === 'darwin') {
      app.dock?.setIcon(
        nativeImage.createFromPath(join(__dirname, 'icons', `TI_Agent_${savedIcon()}_bg.png`)),
      );
    }
    registerSettingsIpc();
    // 本机 MCP 服务：用户开着就自动起。端口与令牌每次启动都换，客户端按配置里那份地址连。
    if (savedMcpServerEnabled()) {
      void setMcpServerRunning(true).catch((error: unknown) =>
        console.error('MCP server start failed', error),
      );
    }
    registerConsentIpc();
    registerBackupIpc();
    registerCacheIpc();
    registerUsageIpc();
    registerTimetableIpc();
    registerTasksIpc();
    registerMediaIpc();
    registerAgentIpc();
    // MCP 服务器在启动时就唤起：工具面在建会话那一刻定稿，开会话时等它连上纯属白等
    // （最多 3 秒）。提前连，等到用户真正发第一条消息时通常已经连好了。
    warmMcpServers();
    registerWorkspaceIpc(subscribeChat, invalidateSessions, refreshProjectTrust);
    registerTerminalIpc();
    registerRemoteIpc();
    registerSearchIpc();
    registerNotificationsIpc();
    registerTodoIpc();
    registerUpdateIpc();
    registerScreenRegionIpc();
    registerVaultIpc();
    registerProjectMemoryIpc();
    registerPromptIpc();
    registerRuntimeIpc();
    initializeNotifications();
    // 回收未被任何会话引用的内联图片（上次运行遗留的草稿图片等）。
    // 不 await：这里要把全部历史会话文件读一遍，放在启动关键路径上会把白屏拉长。
    void gcChatMedia();
    // 收走上次退出时留下的运行状态：哪些会话的最后一轮没跑完。
    // 防止休眠是设置项：DB 起来后立刻按用户的取舍生效，不等下一次启动。
    applyKeepAwake();
    recoverInterruptedSessions();
    if (!smokeTest) {
      const refresh = () => {
        void refreshNotifications().catch((error: unknown) =>
          console.error('Notification refresh failed', error),
        );
      };
      refresh();
      notificationTimer = setInterval(refresh, NOTIFICATION_REFRESH_MS);
      // 定时任务：应用开着才到点执行，退出前收掉定时器。
      startTaskScheduler();
      // 闲置的会话实例定时回收：长跑一天也不会越用越卡。
      startLiveSessionSweep();
      stopUpdateCheck = startBackgroundUpdateCheck();
      // 上次更新没装上（安装器被拦下）时，这里说清一次，而不是让它静静回到旧版本。
      reportMissedInstall();
    }
  })
  .catch((error: unknown) => {
    // 数据库拒绝降级打开（「由更新版本的 TI Agent 创建」）就是从这里冒出来的：
    // 没有这个 catch 只会留下未处理的 rejection，用户看到的是「窗口一直不出现、也没提示」。
    console.error(error);
    const message = error instanceof Error ? error.message : String(error);
    if (!smokeTest) {
      // 数据坏了时只丢一句报错等于把用户锁死：给他备份重置的出路（会先留档）。
      if (isCorruptionError(error)) offerStartupRecovery(message);
      else dialog.showErrorBox('TI Agent 无法启动', message);
    }
    app.exit(1);
  });

// 只把 http(s) 链接交给系统浏览器；无法解析的目标一律留在应用边界内。
function openExternalUrl(url: string): void {
  try {
    const external = new URL(url);
    if (external.protocol === 'https:' || external.protocol === 'http:') {
      void shell.openExternal(external.href);
    }
  } catch {
    // Keep unparseable targets inside the application boundary.
  }
}

async function createWindow(): Promise<void> {
  if (!hasSingleInstanceLock) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    showMainWindow(mainWindow);
    return;
  }
  const window = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 600,
    // 最小高度要容得下「@ 候选菜单向上展开（最高 256px）+ composer + 头部」，
    // 再紧就会像菜单顶出窗口上沿。
    minHeight: 600,
    show: !smokeTest && !startHidden,
    backgroundColor: '#f7f7f8',
    // 任务栏的条目名与提示：页面加载前就是这个名字，别等 <title> 生效。
    title: 'TI Agent',
    icon: nativeImage.createFromPath(
      join(app.getAppPath(), 'assets', `TI_Agent_${savedIcon()}_bg.png`),
    ),
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 打包版不给开开发者工具：调试器就是现成的攻击面。
      devTools: !app.isPackaged,
      additionalArguments: [
        ...(app.isPackaged && process.argv.includes('--updated') ? ['--tiAgent-updated'] : []),
      ],
    },
  });
  mainWindow = window;
  // 冷启动带文件：等页面加载完再推 —— 早推会落在还没挂监听的渲染进程上，直接丢掉。
  if (fileArguments(process.argv).length)
    window.webContents.once('did-finish-load', () => openFilesAsDraft(process.argv));
  attachContextMenu(window.webContents);
  // 首屏之后再载入 Pi 内核（两秒的模块求值）：窗口已经可见时抢主线程的代价最大，
  // 而用户点开会话前它多半已经就位。
  window.webContents.once('did-finish-load', () => {
    void preloadPi().catch((error) => console.error('Pi 载入失败', error));
  });
  window.on('closed', () => {
    mainWindow = undefined;
  });
  // 渲染进程崩了（多半是渲染超大内容时内存爆掉）：应用要活着，托盘里还能重新打开。
  let crashes = 0;
  let lastCrash = 0;
  // 预加载脚本出错时只有这里能看见：主世界拿不到 tiAgent，界面会像“没接上”一样空白。
  window.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error(`预加载脚本出错（${preloadPath}）`, error);
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    console.error('[renderer] 渲染进程退出', details.reason);
    if (details.reason === 'clean-exit' || window.isDestroyed()) return;
    const now = Date.now();
    crashes = now - lastCrash < 60_000 ? crashes + 1 : 1;
    lastCrash = now;
    if (crashes > 2) {
      // 连续崩就是同一段内容把渲染进程撑爆的，再重载也是白转。
      dialog.showErrorBox(
        '界面无法显示',
        '渲染进程连续崩溃，已停止自动重载。请重新启动 TI Agent；如果每次都崩，多半是最近的大段内容或超大文件把它撑爆了。',
      );
      return;
    }
    window.reload();
  });
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    window.hide();
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternalUrl(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    openExternalUrl(url);
  });
  window.webContents.on('will-prevent-unload', (event) => {
    const wasQuitting = quitting;
    quitting = false;
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      buttons: ['抛弃并退出', '继续编辑'],
      defaultId: 1,
      cancelId: 1,
      title: '仍有未保存的内容',
      message: '有未保存的笔记或未发送的邮件，确定抛弃并退出 TI Agent 吗？',
    });
    if (choice === 0) {
      quitting = wasQuitting;
      event.preventDefault();
    }
  });
  const session = window.webContents.session;
  // 渲染进程的 navigator.clipboard.writeText 走 clipboard-sanitized-write 权限；
  // 终端粘贴的 navigator.clipboard.readText 走 clipboard-read 权限；
  // 预览里的 <video> 原生全屏按钮走 fullscreen 权限；其余（通知、定位等）一律拒绝。
  // media 是麦克风与摄像头：语音输入在主窗口录、看屏在采集窗口取摄像头流，都要用。
  const allowClipboardAndFullscreen = (_contents: unknown, permission: string) =>
    permission === 'clipboard-sanitized-write' ||
    permission === 'clipboard-read' ||
    permission === 'fullscreen' ||
    permission === 'media';
  session.setPermissionRequestHandler((contents, permission, callback) =>
    callback(allowClipboardAndFullscreen(contents, permission)),
  );
  session.setPermissionCheckHandler(allowClipboardAndFullscreen);

  const sendWindowState = () => {
    window.webContents.send('window:state', { maximized: window.isMaximized() });
  };
  window.on('maximize', sendWindowState);
  window.on('unmaximize', sendWindowState);

  const devUrl = !app.isPackaged ? process.env.TI_AGENT_DEV_URL : undefined;
  if (devUrl) {
    if (new URL(devUrl).origin !== 'http://127.0.0.1:5173') {
      throw new Error('Unexpected development server origin');
    }
    // 冒烟运行经 URL 参数告知 renderer 跳过首启开屏等一次性界面。
    await window.loadURL(smokeTest ? `${devUrl}?smoke-test=1` : devUrl);
  } else {
    await window.loadFile(
      join(__dirname, '../renderer/index.html'),
      smokeTest ? { query: { 'smoke-test': '1' } } : undefined,
    );
  }
  // 恢复持久化的页面缩放；在页面加载后设置，避免导航重置缩放级别。
  window.webContents.setZoomFactor(savedZoom());

  if (!smokeTest) createTray(window);

  if (smokeTest && !terminalSmokeTest) {
    for (const name of ['white', 'black']) {
      const iconPath = join(app.getAppPath(), 'assets', `TI_Agent_${name}_bg.png`);
      if (nativeImage.createFromPath(iconPath).isEmpty()) {
        throw new Error(`Application icon failed to load: ${iconPath}`);
      }
    }
    const database = new Database(':memory:');
    try {
      database.exec('CREATE TABLE smoke (value TEXT NOT NULL)');
      database.prepare('INSERT INTO smoke VALUES (?)').run('ok');
      const row = database.prepare('SELECT value FROM smoke').get() as { value: string };
      if (row.value !== 'ok') throw new Error('SQLite smoke check failed');
      await new Promise((resolve) => setTimeout(resolve, 300));
      // 哪一条没过要说清楚：一个笼统的 false 没法定位。
      const failed = await window.webContents.executeJavaScript(
        `(() => {
          const checks = {
            main: document.querySelector('main') !== null,
            nav: document.querySelector('aside[aria-label="主导航"]') !== null,
            version: window.tiAgent?.version === ${JSON.stringify(app.getVersion())},
            theme: typeof window.tiAgent?.settings.getTheme === 'function',
            icon: typeof window.tiAgent?.settings.getIcon === 'function',
            zoom: typeof window.tiAgent?.settings.getZoom === 'function',
            fontSize: typeof window.tiAgent?.settings.getFontSize === 'function',
            noRequire: typeof window.require === 'undefined',
          };
          return Object.entries(checks).filter(([, ok]) => !ok).map(([key]) => key);
        })()`,
      );
      if (failed.length)
        throw new Error(`Renderer or preload smoke check failed: ${failed.join(', ')}`);
      // Pi 是纯 ESM 包，只能经动态 import 在 CJS 产物中加载（agent/pi.ts）；
      // 冒烟在 dev 与打包产物两条路径都跑，覆盖该加载真实可用。
      const pi = await loadPi();
      if (typeof pi.createAgentSession !== 'function')
        throw new Error('Pi runtime smoke check failed');
      // 签名与 hardened runtime 可能让 spawn-helper / ConPTY 起不来，打包产物要真起一次 PTY。
      await new Promise<void>((resolve, reject) => {
        const pty = spawnPty(
          locateBash(),
          ['--noprofile', '--norc', '-c', 'echo TI_AGENT_PTY_OK'],
          {
            cols: 80,
            rows: 24,
            ...(process.platform === 'win32' ? { useConptyDll: true } : {}),
          },
        );
        let output = '';
        pty.onData((data) => {
          output += data;
          if (output.includes('TI_AGENT_PTY_OK')) resolve();
        });
        pty.onExit(({ exitCode }) => {
          if (exitCode !== 0) reject(new Error(`PTY smoke check failed (${exitCode}): ${output}`));
        });
      });
      // 代码分析的 worker 在 asar 里：起不来时会静默退回主进程（结果对、但慢）。
      // 这里显式验一次，打包产物里 worker 失效要当场暴露，不能悄悄降级。
      const workerProbe = join(app.getPath('userData'), 'smoke-worker.ts');
      writeFileSync(workerProbe, 'export function smokeSymbol() {\n  return 1;\n}\n');
      const analyzed = await analyzeFiles([{ file: 'smoke-worker.ts', path: workerProbe }]);
      if (!analysisWorkerReady()) throw new Error('Analysis worker smoke check failed');
      if (!analyzed[0]?.symbols.includes('smokeSymbol'))
        throw new Error('Analysis worker smoke result mismatch');
      console.log(
        'Smoke check passed: SQLite, renderer, preload isolation, Agent runtime (ESM), Bash PTY, analysis worker.',
      );
    } finally {
      database.close();
    }
    app.quit();
  }
}

function showMainWindow(window: BrowserWindow): void {
  if (process.platform === 'darwin') app.show();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

/** 任务栏固定区：Windows 自己读这个目录，里面的快捷方式会显示成已固定的任务栏按钮。 */
function taskbarPinPath(): string {
  return join(
    app.getPath('appData'),
    'Microsoft',
    'Internet Explorer',
    'Quick Launch',
    'User Pinned',
    'TaskBar',
    APP_SHORTCUT_NAME,
  );
}

/** 快捷方式可能落在的两层：开始菜单与任务栏固定区。 */
function shortcutDirs(): string[] {
  const appData = app.getPath('appData');
  return [
    join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'),
  ];
}

/**
 * 写安装时用户勾选的快捷方式。必须带 AppUserModelID：窗口侧显式设了同一个 ID，
 * 两边一致才会归并成同一个任务栏图标，而不是「运行一个 + 固定一个」两个条目。
 * 只有 Electron 的 shell.writeShortcutLink 能写这个字段，NSIS 的 CreateShortCut 写不了。
 */
function writeInstallShortcuts(kinds: string[]): void {
  // 开发态的可执行文件是 electron.exe，固定了指向的不是应用本身。
  if (!app.isPackaged) return;
  const target = process.execPath;
  const details = {
    target,
    cwd: dirname(target),
    description: 'TI Agent',
    icon: target,
    iconIndex: 0,
    appUserModelId: APP_USER_MODEL_ID,
  };
  if (kinds.includes('startmenu')) {
    // 覆盖安装器建的那份开始菜单快捷方式，补上应用身份：Windows 的「固定到任务栏」
    // 入口是靠这个身份认人的（系统自己的固定动作只认带身份的快捷方式）。
    shell.writeShortcutLink(
      join(
        app.getPath('appData'),
        'Microsoft',
        'Windows',
        'Start Menu',
        'Programs',
        APP_SHORTCUT_NAME,
      ),
      details,
    );
  }
  if (kinds.includes('desktop')) {
    shell.writeShortcutLink(join(app.getPath('desktop'), APP_SHORTCUT_NAME), details);
  }
  if (kinds.includes('taskbar')) {
    shell.writeShortcutLink(taskbarPinPath(), details);
  }
  // 写完自己这份，把别人挂着同一个身份的清理掉：任务栏只能认一个名字与图标。
  purgeForeignShortcuts(shortcutDirs(), APP_USER_MODEL_ID, APP_SHORTCUT_NAME);
}

/** 托盘提示：有状态就带一句，没状态就还是那句「TI Agent」。 */
function trayTooltip(label: string | null): string {
  return label ? `TI Agent · ${label}` : 'TI Agent';
}

/**
 * 任务状态的两个出口：托盘提示（一直看得见）与等待审批时的单独提醒。
 *
 * 只订阅一次：窗口重建（渲染进程崩了再开）不该让提醒翻倍。
 */
function watchTaskStatus(): void {
  let previous: string | null = null;
  onTaskStatus((status) => {
    tray?.setToolTip(trayTooltip(taskStateLabel(status.state)));
    // 等待审批单独提醒：这是「现在轮到你」，不该只藏在托盘里。
    if (status.state === 'awaiting-approval' && previous !== 'awaiting-approval')
      systemNotifyToast('需要你的确认', status.detail);
    previous = status.state;
  });
}

/** 状态订阅只做一次：窗口重建（渲染进程崩了再开）不该让提醒翻倍。 */
let statusWatchStarted = false;
function startStatusWatchOnce(): void {
  if (statusWatchStarted) return;
  statusWatchStarted = true;
  startTaskStatusWatch();
  watchTaskStatus();
  startTaskStrip();
}

function createTray(window: BrowserWindow): void {
  tray?.destroy();
  const icon = nativeImage
    .createFromPath(join(app.getAppPath(), 'assets', `TI_Agent_${savedIcon()}_bg.png`))
    .resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  // 托盘重建（窗口重建）后提示要接着当前状态，不能退回默认文案。
  tray.setToolTip(trayTooltip(taskStateLabel(currentTaskStatus().state)));
  startStatusWatchOnce();
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开主窗口', click: () => showMainWindow(window) },
      { type: 'separator' },
      {
        label: '新建对话',
        click: () => {
          showMainWindow(window);
          window.webContents.send('window:tray-action', 'new-chat');
        },
      },
      {
        label: '新建项目',
        click: () => {
          showMainWindow(window);
          window.webContents.send('window:tray-action', 'new-project');
        },
      },
      { type: 'separator' },
      {
        label: '关于',
        click: () => {
          showMainWindow(window);
          window.webContents.send('window:tray-action', 'open-about');
        },
      },
      {
        label: '退出',
        click: quitApp,
      },
    ]),
  );
  tray.on('click', () => {
    // 窗口没了（渲染进程崩溃后被销毁）就重新开一个：托盘是最后的入口，不能失灵。
    if (window.isDestroyed()) {
      void createWindow();
      return;
    }
    showMainWindow(window);
  });
}

app
  .whenReady()
  .then(createWindow)
  .catch((error: unknown) => {
    console.error(error);
    app.exit(1);
  });
app.on('window-all-closed', () => {
  // 渲染进程崩了也会走到这里（窗口被销毁）——这时退出就是用户说的「闪退」。
  // 应用本来就常驻托盘，窗口没了就从托盘重新打开，别把整个应用带走。
  if (process.platform !== 'darwin' && !tray) app.quit();
});
// 退出前先结束 Agent 会话：扩展在 session_shutdown 里关掉自己起的子进程（如 MCP 服务器）。
// 收尾是异步的，先拦下这一次退出，最多等 2 秒再退出。拦在 before-quit：will-quit 被拦下后
// Electron 不再响应之后的 app.quit()。
let sessionsClosed = false;
app.on('before-quit', (event) => {
  quitting = true;
  if (!sessionsClosed && hasLiveSessions()) {
    event.preventDefault();
    sessionsClosed = true;
    void shutdownSessions(2000).finally(() => app.quit());
  }
});
app.on('will-quit', () => {
  closeDomainBridge();
  // 代码分析的 worker 线程：留着不退出会拖住进程退出。
  closeAnalysisWorkers();
  tray?.destroy();
  clearInterval(notificationTimer);
  stopTaskScheduler();
  stopUpdateCheck?.();
  // 远端 helper 不等我们说再见：它靠心跳消失后自己退出（最多 5 分钟），这里只关本地隧道。
  // watch 的事件流要先收掉，否则它会在退出过程中试图把通道重新建起来。
  closeRemoteWatch();
  void closeHelper();
  // 端口预览的独立隧道跟 helper 通道无关，也要收掉本地 ssh 进程。
  closeAllPortTunnels();
  // 为「用系统默认程序打开」下载的临时文件：系统程序可能还开着它，删失败就算了（临时目录）。
  void closeRemoteOpens();
  closeDatabase({ forShutdown: true });
});
app.on('activate', () => {
  void createWindow()
    .then(() => {
      if (mainWindow) showMainWindow(mainWindow);
    })
    .catch((error: unknown) => {
      console.error(error);
      app.exit(1);
    });
});
