// settings:* 通道注册。
import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron';
import { z } from 'zod';
import { checkWorkspaceSender } from '../ipc';
import {
  getAgentInstruction,
  getContextCompaction,
  getContextBudget,
  savedFonts,
  savedLocale,
  getKeybindingOverrides,
  getTaskNotificationPrefs,
  iconSchema,
  normalizeFontSize,
  resetKeybindingOverrides,
  savedDesktopNotifications,
  savedExperiments,
  setExperiment,
  savedFontSize,
  savedIcon,
  savedKernelTier,
  savedOpenAtLogin,
  savedSandboxTier,
  savedTheme,
  savedZoom,
  setAgentInstruction,
  setContextBudget,
  setFonts,
  setLocale,
  setContextCompaction,
  setKernelTier,
  setSandboxTier,
  setDesktopNotifications,
  setKeybindingOverrides,
  setTaskNotificationPrefs,
  themeSchema,
  writeSetting,
  zoomSchema,
  savedWatchPeek,
  savedWatchVoice,
  setWatchPeek,
  setWatchVoice,
} from './prefs';
import {
  auditKeepAll,
  auditList,
  auditRollback,
  pruneAudit,
  setAuditKeepAll,
} from '../agent/audit';
import { kernelSandboxCapability } from '../agent/kernel-sandbox';
import { downloadFontFamily, listFontFamilies } from '../fonts';
import { fontOption } from '../../shared/fonts';
import { EXPERIMENT_KEYS } from '../../shared/settings';
import { formatPricing, savePricing, savedPricing } from './pricing';

export function applyTheme(theme: z.infer<typeof themeSchema>): 'system' | 'light' | 'dark' {
  nativeTheme.themeSource = theme;
  return theme;
}

export function registerSettingsIpc(): void {
  ipcMain.handle('settings:get-experiments', (event) => {
    checkWorkspaceSender(event);
    return savedExperiments();
  });
  ipcMain.handle('settings:set-experiment', (event, key, value) => {
    checkWorkspaceSender(event);
    const state = setExperiment(z.enum(EXPERIMENT_KEYS).parse(key), z.boolean().parse(value));
    return state;
  });
  // 上下文策略（试验功能）：自动压缩的余量与保留量。
  ipcMain.handle('settings:get-context-compaction', (event) => {
    checkWorkspaceSender(event);
    return getContextCompaction();
  });
  ipcMain.handle('settings:set-context-compaction', (event, value) => {
    checkWorkspaceSender(event);
    return setContextCompaction(value);
  });
  // 上下文预算档位：会话能积累多少历史，也是单次请求工作集的上限。
  ipcMain.handle('settings:get-context-budget', (event) => {
    checkWorkspaceSender(event);
    return getContextBudget();
  });
  ipcMain.handle('settings:set-context-budget', (event, value) => {
    checkWorkspaceSender(event);
    return setContextBudget(value);
  });
  // 界面语言与字体。
  ipcMain.handle('settings:get-locale', (event) => {
    checkWorkspaceSender(event);
    return savedLocale();
  });
  ipcMain.handle('settings:set-locale', (event, value) => {
    checkWorkspaceSender(event);
    return setLocale(value);
  });
  ipcMain.handle('settings:get-fonts', (event) => {
    checkWorkspaceSender(event);
    return savedFonts();
  });
  ipcMain.handle('settings:set-fonts', (event, value) => {
    checkWorkspaceSender(event);
    return setFonts(value);
  });
  // 字体下载：清单在主进程，渲染层只说「要哪一档」。
  ipcMain.handle('settings:list-font-files', (event) => {
    checkWorkspaceSender(event);
    return listFontFamilies(app.getPath('userData'));
  });
  ipcMain.handle('settings:install-font', async (event, kind, id) => {
    checkWorkspaceSender(event);
    // 下载源由主进程自己的表里查：渲染层不能指定地址，否则等于开了一个任意下载口。
    const which = z.enum(['ui', 'code']).parse(kind);
    const option = fontOption(which, z.string().parse(id));
    if (!option.download) throw new Error('这个字体是系统字体，不需要下载。');
    return downloadFontFamily(app.getPath('userData'), option.family, option.download);
  });
  // 模型价格表（试验功能）：手填每百万 token 单价，把用量换算成钱。
  ipcMain.handle('settings:get-pricing', (event) => {
    checkWorkspaceSender(event);
    return formatPricing(savedPricing());
  });
  ipcMain.handle('settings:set-pricing', (event, value) => {
    checkWorkspaceSender(event);
    const { table, errors } = savePricing(z.string().max(20000).parse(value));
    if (errors.length > 0) throw new Error(errors.join('；'));
    return formatPricing(table);
  });
  ipcMain.handle('settings:get-theme', (event) => {
    checkWorkspaceSender(event);
    return savedTheme();
  });
  ipcMain.handle('settings:set-theme', (event, value) => {
    checkWorkspaceSender(event);
    const theme = themeSchema.parse(value);
    writeSetting('theme', theme);
    return applyTheme(theme);
  });
  // 图标偏好只持久化；窗口/任务栏图标在下次启动创建窗口时生效。
  ipcMain.handle('settings:get-icon', (event) => {
    checkWorkspaceSender(event);
    return savedIcon();
  });
  ipcMain.handle('settings:set-icon', (event, value) => {
    checkWorkspaceSender(event);
    const icon = iconSchema.parse(value);
    writeSetting('icon', icon);
    return icon;
  });
  ipcMain.handle('settings:get-zoom', (event) => {
    checkWorkspaceSender(event);
    return savedZoom();
  });
  ipcMain.handle('settings:set-zoom', (event, value) => {
    checkWorkspaceSender(event);
    const zoom = zoomSchema.parse(value);
    writeSetting('zoom', String(zoom));
    BrowserWindow.fromWebContents(event.sender)?.webContents.setZoomFactor(zoom);
    return zoom;
  });
  // 字号由 renderer 设到根元素 font-size 生效，这里只负责持久化。
  ipcMain.handle('settings:get-font-size', (event) => {
    checkWorkspaceSender(event);
    return savedFontSize();
  });
  ipcMain.handle('settings:set-font-size', (event, value) => {
    checkWorkspaceSender(event);
    const size = normalizeFontSize(value);
    writeSetting('font-size', String(size));
    return size;
  });
  // 开机自启：打包后以系统启动项为准（含任务管理器改动），开发运行不注册 electron.exe。
  ipcMain.handle('settings:get-open-at-login', (event) => {
    checkWorkspaceSender(event);
    if (!app.isPackaged) return savedOpenAtLogin();
    return process.platform === 'win32'
      ? app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin
      : app.getLoginItemSettings().openAtLogin;
  });
  ipcMain.handle('settings:set-open-at-login', (event, value) => {
    checkWorkspaceSender(event);
    const enabled = z.boolean().parse(value);
    if (app.isPackaged && process.platform === 'darwin') {
      app.setLoginItemSettings({ openAtLogin: enabled });
      const actual = app.getLoginItemSettings();
      if (enabled && actual.status === 'requires-approval')
        throw new Error('请在 macOS「系统设置 › 通用 › 登录项」中允许 TI Agent，然后返回重试。');
      if (actual.openAtLogin !== enabled || (!enabled && actual.status === 'requires-approval'))
        throw new Error(
          `macOS 未能${enabled ? '开启' : '关闭'}登录时启动，请在「系统设置 › 通用 › 登录项」中检查 TI Agent。`,
        );
      writeSetting('open-at-login', enabled ? '1' : '0');
      return enabled;
    }
    writeSetting('open-at-login', enabled ? '1' : '0');
    if (app.isPackaged)
      app.setLoginItemSettings({
        openAtLogin: enabled,
        ...(process.platform === 'win32' ? { args: ['--hidden'] } : {}),
      });
    return enabled;
  });
  // 桌面通知提醒：只影响 notifications/system.ts 的桌面弹窗，通知收集与应用内列表不受影响。
  ipcMain.handle('settings:get-desktop-notifications', (event) => {
    checkWorkspaceSender(event);
    return savedDesktopNotifications();
  });
  ipcMain.handle('settings:set-desktop-notifications', (event, value) => {
    checkWorkspaceSender(event);
    return setDesktopNotifications(z.boolean().parse(value));
  });
  // 看屏的两个开关：结果小窗与朗读。
  ipcMain.handle('settings:get-watch-peek', (event) => {
    checkWorkspaceSender(event);
    return savedWatchPeek();
  });
  ipcMain.handle('settings:set-watch-peek', (event, value) => {
    checkWorkspaceSender(event);
    return setWatchPeek(z.boolean().parse(value));
  });
  ipcMain.handle('settings:get-watch-voice', (event) => {
    checkWorkspaceSender(event);
    return savedWatchVoice();
  });
  ipcMain.handle('settings:set-watch-voice', (event, value) => {
    checkWorkspaceSender(event);
    return setWatchVoice(z.boolean().parse(value));
  });
  // Agent 任务通知偏好：Run 终态（completed/failed）是否发系统提醒。
  ipcMain.handle('settings:get-task-notifications', (event) => {
    checkWorkspaceSender(event);
    return getTaskNotificationPrefs();
  });
  ipcMain.handle('settings:set-task-notifications', (event, value) => {
    checkWorkspaceSender(event);
    return setTaskNotificationPrefs(value);
  });
  // 快捷键覆盖项：renderer 用默认表合并后派发；这里只负责校验与持久化。
  ipcMain.handle('settings:get-keybindings', (event) => {
    checkWorkspaceSender(event);
    return getKeybindingOverrides();
  });
  ipcMain.handle('settings:set-keybindings', (event, value) => {
    checkWorkspaceSender(event);
    return setKeybindingOverrides(value);
  });
  ipcMain.handle('settings:reset-keybindings', (event) => {
    checkWorkspaceSender(event);
    return resetKeybindingOverrides();
  });
  // 用户附加 Instruction：随系统提示注入每次 Run（空串表示不注入）。
  ipcMain.handle('settings:get-instruction', (event) => {
    checkWorkspaceSender(event);
    return getAgentInstruction();
  });
  ipcMain.handle('settings:set-instruction', (event, value) => {
    checkWorkspaceSender(event);
    return setAgentInstruction(value);
  });
  // 执行权限档位与执行审计：命令、文件读写的管控强度，以及可追溯、可回滚的记录。
  ipcMain.handle('settings:get-sandbox-tier', (event) => {
    checkWorkspaceSender(event);
    return savedSandboxTier();
  });
  ipcMain.handle('settings:set-sandbox-tier', (event, value) => {
    checkWorkspaceSender(event);
    return setSandboxTier(value);
  });
  // 执行审计的保留策略：默认只留最新的 10 条，用户要「保留全部」时就不删。
  ipcMain.handle('settings:get-audit-keep-all', (event) => {
    checkWorkspaceSender(event);
    return auditKeepAll();
  });
  ipcMain.handle('settings:set-audit-keep-all', (event, value) => {
    checkWorkspaceSender(event);
    const enabled = z.boolean().parse(value);
    setAuditKeepAll(enabled);
    // 切回「只留 10 条」时立刻裁剪一次，不用等下一次写入。
    if (!enabled) pruneAudit();
    return enabled;
  });
  ipcMain.handle('settings:list-audit', (event, limit) => {
    checkWorkspaceSender(event);
    return auditList(z.number().int().min(1).max(500).optional().parse(limit) ?? 100);
  });
  ipcMain.handle('settings:rollback-audit', (event, id) => {
    checkWorkspaceSender(event);
    return auditRollback(z.string().uuid().parse(id));
  });
  // 内核沙箱能力：当前平台能不能启用内核级隔离（只报告，不做准备工作）。
  ipcMain.handle('settings:get-kernel-sandbox', (event) => {
    checkWorkspaceSender(event);
    return kernelSandboxCapability();
  });
  // 内核沙箱档位：低完整性（写隔离）或 AppContainer（再加读隔离）。
  ipcMain.handle('settings:get-kernel-tier', (event) => {
    checkWorkspaceSender(event);
    return savedKernelTier();
  });
  ipcMain.handle('settings:set-kernel-tier', (event, tier) => {
    checkWorkspaceSender(event);
    return setKernelTier(tier);
  });
}
