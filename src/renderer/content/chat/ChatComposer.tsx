import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Popover } from 'radix-ui';
import {
  ArrowUp,
  AtSign,
  Bot,
  Check,
  ChevronDown,
  CircleAlert,
  FileText,
  Globe,
  LoaderCircle,
  Mic,
  Paperclip,
  ScanLine,
  Wand2,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestionMark,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { errorText } from '../../workspace/store';
import type { ComposerContext } from './composer-context';
import { ComposerContextBar } from './composer-context-bar';
import { ReplyCommentRail } from './reply-comment';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/beautifului/atoms/IconButton';
import { ProgressRing } from '@/components/ui/beautifului/atoms/ProgressRing';
import { useNavigationStore } from '../../navigation/view';
import { errorTitle, showToast } from '../../app/toasts';
import { useSessions } from '../../sessions/store';
import type {
  ChatCommandView,
  ChatComment,
  ChatSlashCommand,
  ChatMediaView,
  ContextUsageView,
  ExtensionSessionState,
  LlmProviderView,
  WebSearchEntrySummary,
} from '../../../shared/api';
import { SESSION_COMMANDS } from '../../../shared/api';
import {
  CHAT_ATTACHMENT_MAX,
  CHAT_IMAGE_MAX_BYTES,
  chatFileKindOfFile,
  chatImageToken,
  hasChatImages,
  INLINE_IMAGE_MAX,
  matchChatImageTokens,
} from '../../../shared/chat-input';
import {
  APPROVAL_MODE_DESCRIPTION,
  APPROVAL_MODE_LABEL,
  APPROVAL_MODE_SHORT,
  APPROVAL_MODES,
  DEFAULT_APPROVAL_MODE,
  type ApprovalMode,
} from '../../../shared/permissions';
import type { ChatReference } from './use-chat';
import { effortLevelLabel } from '../../../shared/llm-presets';
import { ComposerEditor, type ComposerEditorHandle } from './ComposerEditor';
import { startVoice, type VoiceSession } from './voice-input';
import { setChatMediaPreview } from './media';
import { loadSessionCommands, useExtensionSessionState } from './extension-session';
import { EffortSlider } from './EffortSlider';
import { useExperimental, useExperimentEnabled } from '../../features/settings/experimental';
import { t } from '../../app/i18n';

/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
const builtinCommands = () => [
  {
    name: t('auto.a14f23af', '日程'),
    prompt: t('auto.547f6a0e', '帮我查看本周的日程安排'),
    hint: t('auto.2064da23', '课程与个人事件'),
  },
  {
    name: t('auto.3d708e8e', '邮件'),
    prompt: t('auto.66ace64e', '帮我查找最近的未读邮件'),
    hint: t('auto.794e2bd0', '已缓存的邮件'),
  },
  {
    name: t('auto.cba1ec75', '资料'),
    prompt: t('auto.7ed1292d', '帮我在课程资料中查找相关文件'),
    hint: t('auto.2e557e44', '搜索并读取资料'),
  },
  {
    name: t('auto.ff093473', '整理'),
    prompt: t('auto.365bdb1b', '帮我把引用资料里的要点整理成一份笔记'),
    hint: t('auto.13c4b0fe', '生成并保存笔记'),
  },
];

type MenuState = { kind: 'slash' | 'mention'; query: string; start: number } | null;

/** 检测光标前的 / 或 @ 触发词；单独输入 / 或 @ 也打开候选（空查询）。 */
function detectMenu(text: string, caret: number): MenuState {
  const before = text.slice(0, caret);
  const slash = /(?:^|\s)\/([^\s]{0,30})$/.exec(before);
  if (slash) return { kind: 'slash', query: slash[1]!, start: caret - slash[1]!.length - 1 };
  const mention = /(?:^|\s)@([^\s@]{0,50})$/.exec(before);
  if (mention)
    return { kind: 'mention', query: mention[1]!, start: caret - mention[1]!.length - 1 };
  return null;
}

function formatSize(size: number): string {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

function formatTokens(tokens: number): string {
  return tokens < 1000 ? '0K' : `${(tokens / 1000).toFixed(1).replace(/\.0$/, '')}K`;
}

function usageTone(percent: number | null): 'ink' | 'orange' | 'red' {
  if (percent === null) return 'ink';
  if (percent >= 90) return 'red';
  if (percent >= 70) return 'orange';
  return 'ink';
}

/** 本会话累计缓存命中率 = cacheRead / (输入 + cacheRead)。main 没给出缓存字段（提供商不上报
 *  缓存）或分母为 0 时显示 —：写成 0% 会把「没有数据」说成「一次都没命中」。 */
export function cacheHitRateText(usage: ContextUsageView): string {
  const { inputTokens, cachedTokens } = usage;
  if (inputTokens === undefined || cachedTokens === undefined) return '—';
  const total = inputTokens + cachedTokens;
  return total > 0 ? `${((cachedTokens / total) * 100).toFixed(1)}%` : '—';
}

/** 花费：按模型目录的官方费率自动算；没有费率就不给数（宁可没有，也不拿 0 元说「没花钱」）。 */
export function costText(usage: ContextUsageView): string | null {
  if (usage.cost === undefined) return null;
  const amount = `¥${usage.cost.toFixed(usage.cost >= 1 ? 2 : 4)}`;
  return usage.costEstimated ? `≈${amount}` : amount;
}

/** 行为统计：检索、命中、缺页与工具调用。一句里说清，不另起面板。 */
export function behaviorText(usage: ContextUsageView): string | null {
  const behavior = usage.behavior;
  if (!behavior) return null;
  if (behavior.tools === 0 && behavior.searches === 0) return null;
  return t('auto.6fb194a9', '检索 {{0}} 次 · 命中 {{1}} · 缺页 {{2}} · 工具 {{3}} 次', {
    0: behavior.searches,
    1: behavior.hits,
    2: behavior.gaps,
    3: behavior.tools,
  });
}

// beautiful-ui PromptBar 的控件样式：选择器触发钮与弹层容器（图标钮用 IconButton atom）。
const triggerButton =
  'flex h-7 min-w-0 shrink items-center gap-1 rounded-control px-1.5 text-xs font-medium text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink';
const menuPanel = 'rounded-card bg-surface p-1 shadow-raised';

export function ChatComposer({
  value,
  onChange,
  onSend,
  onStop,
  onCompact,
  busy,
  configured,
  providerId = null,
  model,
  modelUnavailable = false,
  onModelSelect,
  onModelAuto,
  auto = false,
  effort,
  effortLevels,
  onEffortSelect,
  referenceOptions,
  attachments,
  comments,
  onCommentsChange,
  onAddAttachmentFile,
  onAddAttachmentView,
  onRemoveAttachment,
  contextUsage = null,
  notice = null,
  onDismissNotice,
  hero = false,
  context = null,
  sessionId = null,
}: {
  /** 当前会话：用于 Pi 扩展的 `/` 命令、状态栏与输入框读写；未知时为 null。 */
  sessionId?: string | null;
  /** 新对话的项目浮岛数据；null = 不显示（已有历史或通用池没有项目）。 */
  context?: ComposerContext | null;
  /** 发送前错误（会话层），显示在输入框上方；null = 无。 */
  notice?: string | null;
  onDismissNotice?: () => void;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  /** 压缩上下文（试验功能「上下文策略」开启时才显示按钮）。 */
  onCompact?: () => void;
  busy: boolean;
  configured: boolean;
  /** 会话选中的提供商；模型列表据此标出当前项。 */
  providerId?: string | null;
  model: string;
  /** 会话的模型已停用或被移除：禁止发送，提示另选。 */
  modelUnavailable?: boolean;
  onModelSelect: (provider: LlmProviderView, model: string) => void;
  /** 回到自动模式：模型由路由策略按端点状况挑。 */
  onModelAuto: () => void;
  /** 当前会话处于自动模式（模型没被钉死）。 */
  auto?: boolean;
  /** 当前推理强度档位；未配置时为 null，显示 default 并提供设置入口。 */
  effort: string | null;
  effortLevels: string[];
  onEffortSelect: (level: string) => void;
  referenceOptions: ChatReference[];
  attachments: ChatMediaView[];
  /** 对回复正文的评论（草稿的一部分），显示在附件条上方的独立轨道。 */
  comments: ChatComment[];
  onCommentsChange: (comments: ChatComment[]) => void;
  onAddAttachmentFile: (file: File) => Promise<void>;
  onAddAttachmentView: (view: ChatMediaView) => void;
  onRemoveAttachment: (id: string) => void;
  contextUsage?: ContextUsageView | null;
  hero?: boolean;
}) {
  const editorRef = useRef<ComposerEditorHandle | null>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  // 试验功能「上下文策略」：压缩按钮只在这个子项开着时出现。
  const contextStrategy = useExperimentEnabled('context-strategy');
  useEffect(() => {
    void useExperimental.getState().load();
  }, []);
  const [index, setIndex] = useState(0);
  const itemRef = useRef<HTMLLIElement>(null);
  // 候选菜单 id 逐实例唯一（同页可同时挂多个会话的 composer），选项 id 按序号派生，
  // 供编辑器的 aria-controls / aria-activedescendant 引用。
  const menuListId = `${useId()}-list`;
  const menuOptionId = (position: number) => `${menuListId}-option-${position}`;
  const [dragging, setDragging] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [customCommands, setCustomCommands] = useState<ChatCommandView[]>([]);
  const [extensionCommands, setExtensionCommands] = useState<ChatSlashCommand[]>([]);
  const extensionState = useExtensionSessionState(sessionId);
  // 两列模型面板：打开时读取设置配置保证新鲜；focusedId 是左列当前查看的提供商。
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [providers, setProviders] = useState<LlmProviderView[] | null>(null);
  const [providersFailed, setProvidersFailed] = useState(false);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const focused = providers?.find((provider) => provider.id === focusedId) ?? null;
  const [effortPickerOpen, setEffortPickerOpen] = useState(false);
  // 搜索服务选择器：打开时读取配置保证新鲜；配置的增删改在设置弹窗。
  const [searchPickerOpen, setSearchPickerOpen] = useState(false);
  const [searchEntries, setSearchEntries] = useState<WebSearchEntrySummary[] | null>(null);
  const [searchSelectedId, setSearchSelectedId] = useState<string | null>(null);
  const [searchFailed, setSearchFailed] = useState(false);
  const searchRequest = useRef(0);
  const refreshSearch = () => {
    if (!window.tiAgent) return;
    const request = ++searchRequest.current;
    setSearchFailed(false);
    void window.tiAgent.capability
      ?.listWebSearchOptions()
      .then(({ entries, selectedId }) => {
        if (request !== searchRequest.current) return;
        setSearchEntries(entries);
        setSearchSelectedId(selectedId);
      })
      .catch(() => {
        if (request === searchRequest.current) setSearchFailed(true);
      });
  };
  // 选中态是持久数据，挂载即读：发送首轮会从空态英雄布局切到会话布局重挂 composer，
  // 本地状态归零，不同步的话已开启的搜索会错显成灰色。
  useEffect(() => {
    const unsubscribe = window.tiAgent?.capability?.onWebSearchChanged?.(refreshSearch);
    refreshSearch();
    return () => {
      unsubscribe?.();
      searchRequest.current++;
    };
  }, []);
  // PromptBar 式单一滑动高亮：跟随键盘/鼠标共用的 index，测量当前行位置。
  const [rowBox, setRowBox] = useState<{ top: number; height: number } | null>(null);

  useEffect(() => {
    let active = true;
    void window.tiAgent?.chat
      .listCommands()
      .then((commands) => {
        if (active) setCustomCommands(commands);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // 挂载即预热一次：首次按下 `/` 时扩展命令已在路上，不必从零等扩展握手。
  useEffect(() => {
    void loadSessionCommands(sessionId);
  }, [sessionId]);

  // 打开 `/` 候选时再问会话；命中缓存（30 秒）时立即出结果。
  const slashOpen = menu?.kind === 'slash';
  useEffect(() => {
    if (!slashOpen) return;
    let alive = true;
    void loadSessionCommands(sessionId).then((commands) => alive && setExtensionCommands(commands));
    return () => {
      alive = false;
    };
  }, [slashOpen, sessionId]);

  // 扩展的 getEditorText 是同步接口：正文变化时上报一份给主进程。
  useEffect(() => {
    if (sessionId) window.tiAgent?.packages?.reportEditorText(sessionId, value);
  }, [sessionId, value]);

  const slashItems =
    menu?.kind === 'slash'
      ? [
          ...builtinCommands(),
          ...customCommands.map((command) => ({ ...command, hint: t('auto.4eafa9e9', '自定义') })),
          // TI Agent 的会话命令：插入 `/name ` 留给参数，发送时由 use-chat 拦下执行。
          ...SESSION_COMMANDS.map((command) => ({
            name: command.name,
            prompt: `/${command.name} `,
            hint: ['argumentHint' in command ? command.argumentHint : '', command.description]
              .filter(Boolean)
              .join(' · '),
          })),
          // Pi 扩展命令与模板原样以 `/name ` 交给 Pi，由它执行或展开；与会话命令同名的被它遮住，不列。
          ...extensionCommands
            .filter((command) => !SESSION_COMMANDS.some((item) => item.name === command.name))
            .map((command) => ({
              name: command.name,
              prompt: `/${command.name} `,
              hint: [command.argumentHint, command.description || command.source]
                .filter(Boolean)
                .join(' · '),
            })),
        ].filter((command) => command.name.includes(menu.query))
      : [];
  const mentionItems =
    menu?.kind === 'mention'
      ? referenceOptions
          .filter((option) => option.title.toLowerCase().includes(menu.query.toLowerCase()))
          .slice(0, 8)
      : [];
  const items: (typeof slashItems)[number][] | ChatReference[] =
    menu?.kind === 'slash' ? slashItems : mentionItems;
  const menuOpen = menu !== null && items.length > 0;

  useEffect(() => {
    itemRef.current?.scrollIntoView({ block: 'nearest' });
  }, [index, menuOpen]);

  useLayoutEffect(() => {
    setRowBox(
      itemRef.current
        ? { top: itemRef.current.offsetTop, height: itemRef.current.offsetHeight }
        : null,
    );
  }, [index, menuOpen, items.length]);

  const handleCaret = (text: string, caret: number) => {
    if (fileError) setFileError(null);
    const next = detectMenu(text, caret);
    // 候选词变化时高亮从头开始；同词内移动光标保留当前高亮。
    if (next?.kind !== menu?.kind || next?.query !== menu?.query) setIndex(0);
    setMenu(next);
  };

  const handleSelect = (position: number) => {
    if (!menu) return;
    const caret = editorRef.current?.selectionStart() ?? value.length;
    if (menu.kind === 'slash') {
      const command = slashItems[position];
      if (!command) return;
      editorRef.current?.replaceRange(menu.start, caret, command.prompt);
    } else {
      const option = mentionItems[position];
      if (!option) return;
      // 引用即文本：原位留下「@相对路径」token（尾随空格隔开后续输入），发送时解析回 key。
      editorRef.current?.replaceRange(menu.start, caret, `@${option.title} `);
    }
    setMenu(null);
    setIndex(0);
  };

  const insertMention = () => {
    const caret = editorRef.current?.selectionStart() ?? value.length;
    editorRef.current?.insertAt(caret, '@');
  };

  /** 插入一张已暂存的内联图片 token，返回新的插入位置（批量拖入时逐张顺延）。 */
  const insertImageView = (view: ChatMediaView, pos: number) => {
    setChatMediaPreview(view.id, view.previewUrl);
    const token = `${chatImageToken(view.id, view.name)} `;
    editorRef.current?.insertAt(pos, token);
    return pos + token.length;
  };

  const addFiles = async (files: File[], pos: number) => {
    if (!window.tiAgent) return;
    let insertPos = pos;
    // 闭包里的 value 不含本轮已插入的 token，循环内自计数防止批量拖入绕过上限。
    let imageCount = matchChatImageTokens(value).length;
    let attachmentCount = attachments.length;
    for (const file of files) {
      const kind = await chatFileKindOfFile(file);
      try {
        if (kind === 'image') {
          // 与选择路径同一句文案；主进程在 IPC 之后才校验张数。
          if (imageCount >= INLINE_IMAGE_MAX)
            throw new Error(t('auto.04fe10b1', '最多插入 {{0}} 张图片', { 0: INLINE_IMAGE_MAX }));
          // 上限本来在主进程校验，但那是收下整个文件之后：先看大小，别把几 MB 读进渲染进程。
          if (file.size > CHAT_IMAGE_MAX_BYTES)
            throw new Error(
              t('auto.32992c65', '图片超过 {{0}} MB 上限', {
                0: CHAT_IMAGE_MAX_BYTES / 1024 / 1024,
              }),
            );
          const bytes = new Uint8Array(await file.arrayBuffer());
          const view = await window.tiAgent.chat.stageMedia({ name: file.name, bytes });
          insertPos = insertImageView(view, insertPos);
          imageCount += 1;
        } else {
          if (attachmentCount >= CHAT_ATTACHMENT_MAX)
            throw new Error(t('auto.9ba78b30', '附件最多 {{0}} 个', { 0: CHAT_ATTACHMENT_MAX }));
          await onAddAttachmentFile(file);
          attachmentCount += 1;
        }
        setFileError(null);
      } catch (e) {
        setFileError(errorText(e));
      }
    }
  };

  const pickFiles = () => {
    if (!window.tiAgent) return;
    void window.tiAgent.chat
      .pickMedia()
      .then((views) => {
        let insertPos = editorRef.current?.selectionStart() ?? value.length;
        let imageCount = matchChatImageTokens(value).length;
        let attachmentCount = attachments.length;
        for (const view of views) {
          try {
            if (view.kind === 'image') {
              if (imageCount >= INLINE_IMAGE_MAX) {
                setFileError(t('auto.04fe10b1', '最多插入 {{0}} 张图片', { 0: INLINE_IMAGE_MAX }));
                void window.tiAgent?.chat.releaseMedia([view.id]);
                continue;
              }
              insertPos = insertImageView(view, insertPos);
              imageCount += 1;
            } else {
              if (attachmentCount >= CHAT_ATTACHMENT_MAX)
                throw new Error(
                  t('auto.9ba78b30', '附件最多 {{0}} 个', { 0: CHAT_ATTACHMENT_MAX }),
                );
              onAddAttachmentView(view);
              attachmentCount += 1;
            }
          } catch (error) {
            void window.tiAgent?.chat.releaseMedia([view.id]);
            setFileError(errorText(error));
          }
        }
      })
      .catch((e) => setFileError(errorText(e)));
  };

  // 截图：覆盖层框选并标注后，主进程把 PNG 落成聊天图片，这里把 token 插进输入框。
  const takeScreenRegion = async () => {
    if (!window.tiAgent) return;
    if (matchChatImageTokens(value).length >= INLINE_IMAGE_MAX) {
      setFileError(t('auto.04fe10b1', '最多插入 {{0}} 张图片', { 0: INLINE_IMAGE_MAX }));
      return;
    }
    const bridge = window.tiAgent?.screenRegion;
    if (!bridge) {
      setFileError(t('screenRegion.unavailable', '截图功能暂时不可用'));
      return;
    }
    try {
      const result = await bridge.start();
      if (!result.ok) {
        // 用户自己取消不是错误，不弹提示。
        if (result.error) setFileError(result.error);
        return;
      }
      if (!result.token) return;
      // 内联图片 chip 要有缩略图：先取预览再插入，插入后就来不及补了。
      const id = matchChatImageTokens(result.token)[0]?.[2];
      if (id) {
        const preview = await window.tiAgent.chat.readMediaPreview(id).catch(() => null);
        if (preview) setChatMediaPreview(id, preview);
      }
      const caret = editorRef.current?.selectionStart() ?? value.length;
      editorRef.current?.insertAt(caret, `${result.token} `);
    } catch (error) {
      setFileError(errorText(error));
    }
  };

  // 提示词优化：把随手写的一句话改写成更清楚、可执行的请求；结果只填回输入框。
  const [optimizing, setOptimizing] = useState(false);
  const optimizePrompt = async () => {
    if (!window.tiAgent || optimizing || !value.trim()) return;
    setOptimizing(true);
    try {
      const result = await window.tiAgent.prompt.optimize(sessionId, value);
      editorRef.current?.replaceRange(0, value.length, result.text);
      onChange(result.text);
    } catch (error) {
      setFileError(errorText(error));
    } finally {
      setOptimizing(false);
    }
  };

  // 候选菜单的键盘协议：菜单打开时消费按键并移动高亮，否则交回编辑器默认行为。
  const menuApi = {
    onKey: (key: 'down' | 'up' | 'select' | 'close'): boolean => {
      if (!menuOpen) return false;
      if (key === 'close') {
        setMenu(null);
        setIndex(0);
        return true;
      }
      if (key === 'down') {
        setIndex((current) => (current + 1) % items.length);
        return true;
      }
      if (key === 'up') {
        setIndex((current) => (current - 1 + items.length) % items.length);
        return true;
      }
      handleSelect(index);
      return true;
    },
  };

  const canSend =
    value.trim().length > 0 ||
    hasChatImages(value) ||
    attachments.length > 0 ||
    comments.length > 0;

  const sendable = configured && !modelUnavailable && canSend;

  // 按住说话：按下开始录，松开自动转成文字插到光标处。
  //
  // 复用现成的录音与转写通路（startVoice/stop），只是把「点一下开始」换成「按住开始」。
  const [holding, setHolding] = useState(false);
  const holdRef = useRef<{ session: Promise<VoiceSession> } | null>(null);

  // 组件没了就把麦克风放掉：否则任务栏上的录音指示灯会一直亮着。
  useEffect(
    () => () => {
      const pending = holdRef.current;
      holdRef.current = null;
      void pending?.session.then((session) => session.cancel()).catch(() => {});
    },
    [],
  );

  const startHold = () => {
    if (!sessionId || holdRef.current) return;
    setHolding(true);
    // 录音是异步的（要开麦）：松手可能比它快，所以先记下 promise，抬手时再等它。
    const pending = { session: startVoice(sessionId) };
    holdRef.current = pending;
    void pending.session.catch((error) => {
      holdRef.current = null;
      setHolding(false);
      showToast({
        variant: 'error',
        title: t('voice.micDenied', '拿不到麦克风'),
        description: errorText(error),
      });
    });
  };

  const endHold = async () => {
    const pending = holdRef.current;
    holdRef.current = null;
    setHolding(false);
    if (!pending) return;
    try {
      const session = await pending.session;
      const result = await session.stop();
      if (result.text) {
        const caret = editorRef.current?.selectionStart() ?? value.length;
        editorRef.current?.insertAt(caret, result.text);
      }
      if (result.note)
        showToast({
          variant: 'neutral',
          title: t('voice.note', '语音识别说明'),
          description: result.note,
        });
      if (!result.text)
        showToast({
          variant: 'error',
          title: t('voice.empty', '没有听清'),
          description: t('voice.emptyHint', '离麦克风近一点、说慢一点再试一次。'),
        });
    } catch (error) {
      showToast({
        variant: 'error',
        title: t('voice.failed', '语音转写失败'),
        description: errorText(error),
      });
    }
  };

  const openModelPicker = (open: boolean) => {
    setModelPickerOpen(open);
    if (!open || !window.tiAgent) return;
    setProvidersFailed(false);
    window.tiAgent.llm
      .list()
      .then((views) => {
        const enabled = views.filter((view) => view.enabled);
        setProviders(enabled);
        setFocusedId(enabled.find((view) => view.id === providerId)?.id ?? enabled[0]?.id ?? null);
      })
      .catch(() => setProvidersFailed(true));
  };

  const openSearchPicker = (open: boolean) => {
    setSearchPickerOpen(open);
    if (open) refreshSearch();
  };

  const selectSearchEntry = async (id: string | null) => {
    if (!window.tiAgent) return;
    try {
      await window.tiAgent.capability.selectWebSearchEntry(id);
      refreshSearch();
      setSearchPickerOpen(false);
    } catch (cause) {
      setFileError(errorText(cause));
      setSearchPickerOpen(false);
    }
  };

  const selectedSearch = searchEntries?.find(({ id }) => id === searchSelectedId) ?? null;

  return (
    <div className="relative">
      {/* 新对话的项目浮岛：项目与分支各一个可点胶囊；有历史后 context 为 null 就撤掉。 */}
      {context && <ComposerContextBar context={context} />}
      {/* 提示条浮在输入框上方，不推移输入框与消息列表。 */}
      {(fileError ?? notice) && (
        <ComposerNotice
          message={(fileError ?? notice)!}
          onDismiss={fileError ? () => setFileError(null) : onDismissNotice}
        />
      )}
      <div
        className={cn(
          '@container relative rounded-window border border-line bg-surface shadow-card transition-colors duration-150 focus-within:border-line-strong',
          dragging && 'border-transparent',
        )}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          setDragging(false);
          const files = [...(event.dataTransfer?.files ?? [])];
          if (!files.length) return;
          event.preventDefault();
          void addFiles(files, editorRef.current?.selectionStart() ?? value.length);
        }}
      >
        {dragging && (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-window border-2 border-dashed border-line-strong bg-page/80 text-13 text-ink-3">
            {t('auto.e3389404', '松开以添加图片或附件')}
          </div>
        )}
        {(comments.length > 0 || attachments.length > 0) && (
          <div className="grid gap-1.5 px-3 pt-3">
            {comments.length > 0 && (
              <ReplyCommentRail comments={comments} onChange={onCommentsChange} />
            )}
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {attachments.map((item) => (
                  <ComposerChip
                    detail={formatSize(item.size)}
                    icon={<FileText />}
                    key={item.id}
                    label={item.name}
                    onRemove={() => onRemoveAttachment(item.id)}
                    removeLabel={t('auto.c3171579', '移除附件 {{0}}', { 0: item.name })}
                  />
                ))}
              </div>
            )}
          </div>
        )}
        {extensionState && <ExtensionBar placement="aboveEditor" state={extensionState} />}
        <ComposerEditor
          className="@max-[220px]:[&_[aria-hidden='true']]:truncate"
          handleRef={editorRef}
          hero={hero}
          menu={menuApi}
          menuAria={{
            activeId: menuOpen && index < items.length ? menuOptionId(index) : null,
            listId: menuListId,
            open: menuOpen,
          }}
          onChange={onChange}
          onCaret={handleCaret}
          onDropHandled={() => setDragging(false)}
          onFiles={(files, pos) => void addFiles(files, pos)}
          onSend={() => {
            if (canSend && !modelUnavailable) onSend();
          }}
          placeholderText={
            hero
              ? t('auto.e53a71f4', '有什么可以帮你？')
              : t('auto.863ca88b', '回复…  @ 引用文件，/ 指令')
          }
          referenceOptions={referenceOptions}
          value={value}
        />
        {extensionState && <ExtensionBar placement="belowEditor" state={extensionState} />}
        <div className="flex items-center gap-1 px-2.5 pb-2.5 pt-1 @max-[160px]:gap-0.5 @max-[160px]:px-1.5">
          <IconButton
            aria-label={t('auto.90e4a294', '添加图片或附件')}
            onClick={pickFiles}
            title={t('auto.90e4a294', '添加图片或附件')}
          >
            <Paperclip />
          </IconButton>
          <IconButton
            aria-label={t('auto.4d95952e', '引用资料')}
            onClick={insertMention}
            title={t('auto.ceac4473', '引用资料（@）')}
          >
            <AtSign />
          </IconButton>
          <Popover.Root onOpenChange={openSearchPicker} open={searchPickerOpen}>
            <Popover.Trigger asChild>
              <IconButton
                aria-label={
                  selectedSearch
                    ? t('auto.904a7fcf', '联网搜索：{{0}}', { 0: selectedSearch.name })
                    : t('auto.efa4c2d0', '联网搜索：未开启')
                }
                title={
                  selectedSearch
                    ? t('auto.904a7fcf', '联网搜索：{{0}}', { 0: selectedSearch.name })
                    : t('auto.efa4c2d0', '联网搜索：未开启')
                }
              >
                <Globe className={selectedSearch ? 'text-success' : undefined} />
              </IconButton>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="start"
                className={cn('z-50 w-64', menuPanel)}
                side="bottom"
                sideOffset={6}
                style={{
                  animation: 'pop-in 180ms cubic-bezier(0.23,1,0.32,1) both',
                  transformOrigin: 'top center',
                }}
              >
                {searchEntries === null ? (
                  <p className="px-2 py-3 text-xs text-ink-3">
                    {searchFailed
                      ? t('auto.d86fa026', '搜索配置加载失败')
                      : t('auto.f34c7f40', '正在加载搜索配置…')}
                  </p>
                ) : searchEntries.length === 0 ? (
                  <div className="grid gap-2 px-1.5 py-2">
                    <p className="text-xs text-ink-3">
                      {t(
                        'auto.584022bd',
                        '还没有搜索服务配置，可在设置 › 内置能力 的「网络」分组中添加。',
                      )}
                    </p>
                    <Button
                      className="w-full justify-start [&_svg]:size-3.5"
                      onClick={() => {
                        setSearchPickerOpen(false);
                        useNavigationStore.getState().openSettings('capabilities');
                      }}
                      size="sm"
                      variant="outline"
                    >
                      <Settings />
                      {t('auto.aa9a80e7', '打开设置 › 内置能力')}
                    </Button>
                  </div>
                ) : (
                  <ul aria-label={t('auto.f30b4fa1', '联网搜索')}>
                    <li>
                      <button
                        aria-checked={searchSelectedId === null}
                        className={cn(
                          'flex h-8 w-full items-center gap-2 rounded-chip px-2 text-left text-13 transition-colors',
                          searchSelectedId === null
                            ? 'bg-hover font-medium text-ink'
                            : 'text-ink-2 hover:bg-hover hover:text-ink',
                        )}
                        onClick={() => void selectSearchEntry(null)}
                        role="radio"
                        type="button"
                      >
                        <span className="truncate">{t('auto.3fd47edc', '关闭')}</span>
                        {searchSelectedId === null && (
                          <Check className="ms-auto size-3 shrink-0 text-ink" strokeWidth={2.5} />
                        )}
                      </button>
                    </li>
                    {searchEntries.map((entry) => (
                      <li key={entry.id}>
                        <button
                          aria-checked={entry.id === searchSelectedId}
                          className={cn(
                            'flex h-8 w-full items-center gap-2 rounded-chip px-2 text-left text-13 transition-colors',
                            entry.id === searchSelectedId
                              ? 'bg-hover font-medium text-ink'
                              : 'text-ink-2 hover:bg-hover hover:text-ink',
                          )}
                          onClick={() => void selectSearchEntry(entry.id)}
                          role="radio"
                          type="button"
                        >
                          <span className="truncate">{entry.name}</span>
                          {entry.provider === 'deepseek' && (
                            <span className="shrink-0 text-2xs text-ink-3">
                              {t('auto.7520e642', '按次计费')}
                            </span>
                          )}
                          {entry.id === searchSelectedId && (
                            <Check className="ms-auto size-3 shrink-0 text-ink" strokeWidth={2.5} />
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <IconButton
            aria-label={t('screenRegion.capture', '截图')}
            onClick={() => void takeScreenRegion()}
            title={t('screenRegion.capture', '截图')}
          >
            <ScanLine />
          </IconButton>
          <IconButton
            aria-label={t('prompt.optimize', '优化提示词')}
            disabled={!value.trim() || optimizing}
            onClick={() => void optimizePrompt()}
            title={t('prompt.optimizeTitle', '把这段话改写得更清楚再发')}
          >
            <Wand2 />
          </IconButton>
          <div className="flex-1" />
          {configured && contextUsage && (
            <ContextIndicator
              onCompact={contextStrategy ? onCompact : undefined}
              usage={contextUsage}
            />
          )}
          {configured && sessionId && <ApprovalModePicker sessionId={sessionId} />}
          {configured && (
            <Popover.Root onOpenChange={openModelPicker} open={modelPickerOpen}>
              <Popover.Trigger asChild>
                <button
                  aria-label={t('auto.43de42b3', '模型服务')}
                  className={cn(
                    triggerButton,
                    '@max-[220px]:px-1.5',
                    modelUnavailable && 'text-red hover:text-red',
                  )}
                  title={
                    modelUnavailable
                      ? t('auto.3268e73c', '{{0}}（已停用或被移除，请另选模型）', { 0: model })
                      : auto
                        ? t('settings.routingAutoHint', '自动（按策略）· 当前 {{0}}', { 0: model })
                        : model
                  }
                  type="button"
                >
                  <span className="truncate @max-[220px]:hidden">
                    {modelUnavailable
                      ? t('auto.634fec7f', '{{0}} · 已停用', { 0: model })
                      : auto
                        ? t('settings.routingAuto', '自动（按策略）')
                        : model}
                  </span>
                  <Bot className="hidden size-3.5 @max-[220px]:block" />
                  <ChevronDown className="size-3 @max-[220px]:hidden" />
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  className={cn('z-50 w-80', menuPanel)}
                  side="bottom"
                  sideOffset={6}
                  style={{
                    animation: 'pop-in 180ms cubic-bezier(0.23,1,0.32,1) both',
                    transformOrigin: 'top center',
                  }}
                >
                  {providers === null ? (
                    providersFailed ? (
                      <p className="px-2 py-3 text-xs text-ink-3">
                        {t('auto.91f378ea', '模型列表加载失败')}
                      </p>
                    ) : (
                      <p className="px-2 py-3 text-xs text-ink-3">
                        {t('auto.73a4c15c', '正在加载模型列表…')}
                      </p>
                    )
                  ) : providers.length === 0 ? (
                    <div className="grid gap-2 px-1.5 py-2">
                      <p className="text-xs text-ink-3">
                        {t(
                          'auto.105a46b5',
                          '还没有启用的模型供应商，可在设置 › 模型供应商 中添加或启用。',
                        )}
                      </p>
                      <Button
                        className="w-full justify-start [&_svg]:size-3.5"
                        onClick={() => {
                          setModelPickerOpen(false);
                          useNavigationStore.getState().openSettings('providers');
                        }}
                        size="sm"
                        variant="outline"
                      >
                        <Settings />
                        {t('auto.9a168772', '打开设置 › 模型供应商')}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex gap-0.5">
                      <ul
                        aria-label={t('auto.43de42b3', '模型服务')}
                        className="max-h-64 w-28 shrink-0 overflow-y-auto"
                      >
                        <li>
                          <button
                            className={cn(
                              'flex h-7.5 w-full items-center gap-1 rounded-chip px-2 text-left text-13 transition-colors',
                              auto
                                ? 'bg-hover font-medium text-ink'
                                : 'text-ink-2 hover:bg-hover hover:text-ink',
                            )}
                            onClick={() => {
                              setModelPickerOpen(false);
                              onModelAuto();
                            }}
                            type="button"
                          >
                            <span className="truncate">
                              {t('settings.routingAuto', '自动（按策略）')}
                            </span>
                            {auto && (
                              <Check
                                className="ms-auto size-3 shrink-0 text-ink"
                                strokeWidth={2.5}
                              />
                            )}
                          </button>
                        </li>
                        {providers.map((provider) => (
                          <li key={provider.id}>
                            <button
                              className={cn(
                                'flex h-7.5 w-full items-center gap-1 rounded-chip px-2 text-left text-13 transition-colors',
                                provider.id === focusedId
                                  ? 'bg-hover font-medium text-ink'
                                  : 'text-ink-2 hover:bg-hover hover:text-ink',
                              )}
                              onClick={() => setFocusedId(provider.id)}
                              type="button"
                            >
                              <span className="truncate">{provider.name}</span>
                              {provider.id === providerId && (
                                <span
                                  aria-label={t('auto.be5d9a09', '本会话使用')}
                                  className="ms-auto size-1.5 shrink-0 rounded-full bg-green"
                                  title={t('auto.be5d9a09', '本会话使用')}
                                />
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                      <ul
                        aria-label={t('auto.c98e118e', '模型')}
                        className="max-h-64 min-w-0 flex-1 overflow-y-auto border-l border-line pl-1.5"
                      >
                        {focused?.models.map((item) => (
                          <li key={item}>
                            <button
                              className={cn(
                                'flex h-7.5 w-full items-center gap-1 rounded-chip px-2 text-left text-13 transition-colors',
                                focused.id === providerId && model === item
                                  ? 'bg-hover font-medium text-ink'
                                  : 'text-ink-2 hover:bg-hover hover:text-ink',
                              )}
                              onClick={() => {
                                setModelPickerOpen(false);
                                onModelSelect(focused, item);
                              }}
                              type="button"
                            >
                              <span className="truncate">{item}</span>
                              {focused.id === providerId && model === item && (
                                <Check
                                  className="ms-auto size-3 shrink-0 text-ink"
                                  strokeWidth={2.5}
                                />
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          )}
          {configured && (
            <Popover.Root onOpenChange={setEffortPickerOpen} open={effortPickerOpen}>
              <Popover.Trigger asChild>
                <button
                  aria-label={t('auto.9c41b3a9', '思考强度')}
                  // 中窄容器（≤260px）收成图标而非整颗消失，极窄（≤160px）才随次要按钮退场。
                  className={cn(triggerButton, '@max-[260px]:px-1.5 @max-[160px]:hidden')}
                  // 目录里没有的模型：思考能力未知，如实说「未知」而不是显示一个像样的默认值。
                  title={
                    effortLevels.length === 0
                      ? t('auto.da06bce4', '这个模型不在能力目录里，思考强度未知（当前按关闭处理）')
                      : t('auto.9c41b3a9', '思考强度')
                  }
                  type="button"
                >
                  <span className="truncate @max-[260px]:hidden">
                    {effortLevels.length === 0
                      ? t('auto.4d8c1c5b', '未知')
                      : effortLevelLabel(effort)}
                  </span>
                  <Sparkles className="hidden size-3.5 @max-[260px]:block" />
                  <ChevronDown className="size-3 @max-[260px]:hidden" />
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  className={cn('z-50', effortLevels.length ? 'w-56' : 'w-80', menuPanel)}
                  side="bottom"
                  sideOffset={6}
                  style={{
                    animation: 'pop-in 180ms cubic-bezier(0.23,1,0.32,1) both',
                    transformOrigin: 'top center',
                  }}
                >
                  {effortLevels.length === 0 ? (
                    <div className="grid gap-2 px-1.5 py-2">
                      <p className="text-xs text-ink-3">
                        {t(
                          'auto.67b0bf89',
                          '该模型没有可选的思考强度档位。若它支持思考强度，可在设置 › 模型供应商 里勾选后保存。',
                        )}
                      </p>
                      <Button
                        className="w-full justify-start [&_svg]:size-3.5"
                        onClick={() => {
                          setEffortPickerOpen(false);
                          useNavigationStore.getState().openSettings('providers');
                        }}
                        size="sm"
                        variant="outline"
                      >
                        <Settings />
                        {t('auto.9a168772', '打开设置 › 模型供应商')}
                      </Button>
                    </div>
                  ) : (
                    <EffortSlider
                      levels={effortLevels}
                      onCommit={(level) => {
                        setEffortPickerOpen(false);
                        onEffortSelect(level);
                      }}
                      value={effort}
                    />
                  )}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          )}
          <IconButton
            aria-label={t('voice.hold', '按住说话')}
            className={holding ? 'bg-red text-white hover:bg-red hover:text-white' : ''}
            disabled={!sessionId}
            onPointerDown={startHold}
            onPointerUp={() => void endHold()}
            onPointerCancel={() => void endHold()}
            title={t('voice.holdHint', '按住说话，松开转成文字')}
          >
            {holding ? <Square className="size-3 fill-current" /> : <Mic className="size-4" />}
          </IconButton>
          {busy ? (
            <IconButton
              aria-label={t('auto.3bd371fc', '停止执行')}
              className="bg-ink text-surface hover:bg-ink hover:text-surface hover:opacity-90"
              onClick={onStop}
              title={t('auto.3bd371fc', '停止执行')}
            >
              <Square className="size-3 fill-current" />
            </IconButton>
          ) : (
            <IconButton
              aria-label={t('auto.edecf0ae', '发送')}
              disabled={!sendable}
              onClick={onSend}
              style={{
                background: sendable ? 'var(--ink)' : 'var(--line-strong)',
                color: sendable ? 'var(--surface)' : 'var(--ink-2)',
              }}
              title={
                modelUnavailable
                  ? t('auto.4e942597', '这个会话的模型已停用，请先另选模型')
                  : t('auto.edecf0ae', '发送')
              }
            >
              <ArrowUp className="size-4" strokeWidth={2.4} />
            </IconButton>
          )}
        </div>
        {/* min-w-56 下限在窄容器会越出 composer 边界（分屏时压到相邻组），≤260px 时收为贴容器宽。 */}
        {menuOpen && (
          <ul
            // 只保留 absolute：relative 与 absolute 同时写时生成 CSS 谁生效不确定，实测会掉回
            // 文档流向下撑开布局；父容器（composer 外框）已是 relative，向上展开由 bottom-full 定住。
            // 高亮块与 li 都靠本元素的绝对定位建立包含块，不能改成 static。
            className="absolute bottom-full left-0 z-20 mb-2 max-h-64 w-full min-w-56 overflow-auto rounded-card bg-surface p-1 shadow-raised @max-[260px]:min-w-0"
            id={menuListId}
            role="listbox"
            style={{
              animation: 'pop-in 180ms cubic-bezier(0.23,1,0.32,1) both',
              transformOrigin: 'bottom center',
            }}
          >
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-1 rounded-chip bg-hover"
              style={{
                top: rowBox?.top ?? 0,
                height: rowBox?.height ?? 0,
                opacity: rowBox ? 1 : 0,
                transition:
                  'top 220ms cubic-bezier(0.23,1,0.32,1), height 220ms cubic-bezier(0.23,1,0.32,1), opacity 150ms ease',
              }}
            />
            {items.map((item, position) => (
              <li
                aria-selected={position === index}
                className="relative z-10 flex h-9 w-full items-center gap-2.5 rounded-chip px-2 text-left"
                id={menuOptionId(position)}
                key={'name' in item ? item.name : item.key}
                // 阻止点击选项时编辑器失焦。
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setIndex(position)}
                onClick={() => handleSelect(position)}
                ref={position === index ? itemRef : undefined}
                role="option"
              >
                {menu?.kind === 'mention' ? (
                  <FileText className="size-3.5 shrink-0 text-ink-3" />
                ) : (
                  <span className="shrink-0 font-mono text-13 text-ink-3">/</span>
                )}
                {'name' in item ? (
                  <>
                    <span className="shrink-0 text-13 font-medium text-ink">/{item.name}</span>
                    <span className="min-w-0 flex-1 truncate text-xs text-ink-3">{item.hint}</span>
                  </>
                ) : (
                  <MentionTitle title={item.title} />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** 引用候选：文件名强调蓝加粗在前，所在目录以小字灰阶缀后（过长省略号截断）。 */
function MentionTitle({ title }: { title: string }) {
  const at = title.lastIndexOf('/');
  const dir = at < 0 ? '' : title.slice(0, at + 1);
  const name = at < 0 ? title : title.slice(at + 1);
  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-1.5 text-13">
      <span className="shrink-0 font-semibold" style={{ color: 'var(--cal-blue-text)' }}>
        {name}
      </span>
      {dir && <span className="min-w-0 truncate text-2xs text-ink-3">{dir}</span>}
    </span>
  );
}

function ComposerChip({
  icon,
  label,
  detail,
  onRemove,
  removeLabel,
}: {
  icon: ReactNode;
  label: string;
  detail?: string;
  onRemove: () => void;
  removeLabel: string;
}) {
  return (
    <span
      className="flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-control bg-field pr-0.5 pl-2 text-xs text-ink-2 shadow-hairline [&>svg]:size-3.5 [&>svg]:shrink-0 [&>svg]:text-ink-3"
      style={{ animation: 'pop-in 200ms cubic-bezier(0.23,1,0.32,1) both' }}
      title={label}
    >
      {icon}
      <span className="truncate">{label}</span>
      {detail && <span className="shrink-0 text-ink-3">{detail}</span>}
      <IconButton
        aria-label={removeLabel}
        className="size-6 rounded-chip [&_svg]:size-3"
        onClick={onRemove}
      >
        <X className="size-3" strokeWidth={2.2} />
      </IconButton>
    </span>
  );
}

/** composer 上方的提示条：发送前的错误（未配置、文件不支持、引用未保存）。 */
/** Pi 扩展写到输入框的状态：文本小部件按位置分开，状态栏与工作提示跟在上方那一组里。
 *  都是扩展给的纯文本，等宽显示保留它们自己的对齐。 */
function ExtensionBar({
  placement,
  state,
}: {
  placement: 'aboveEditor' | 'belowEditor';
  state: ExtensionSessionState;
}) {
  const widgets = state.widgets.filter((widget) => widget.placement === placement);
  const statuses = placement === 'aboveEditor' ? state.statuses : [];
  const working = placement === 'aboveEditor' ? state.workingMessage : null;
  if (!widgets.length && !statuses.length && !working) return null;
  return (
    <div
      aria-label={t('auto.176840fe', '扩展状态')}
      className={cn(
        'grid gap-1 px-3 text-xs text-ink-3',
        placement === 'aboveEditor' ? 'pt-2.5' : 'pb-1',
      )}
      role="status"
    >
      {widgets.map((widget) => (
        <pre
          className="overflow-x-auto font-mono text-2xs leading-relaxed whitespace-pre"
          key={widget.key}
        >
          {widget.lines.join('\n')}
        </pre>
      ))}
      {(statuses.length > 0 || working) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {working && (
            <span className="flex items-center gap-1.5">
              <LoaderCircle className="size-3 animate-spin" />
              {working}
            </span>
          )}
          {statuses.map((status) => (
            <span className="truncate" key={status.key} title={status.text}>
              {status.text}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function ComposerNotice({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  return (
    <div
      className="absolute inset-x-0 bottom-full z-10 mb-2 flex items-start gap-2 rounded-card bg-surface bg-[linear-gradient(var(--red-tint),var(--red-tint))] px-3 py-1.5 text-13 leading-6 text-ink shadow-hairline"
      role="alert"
      style={{ animation: 'pop-in 180ms cubic-bezier(0.23,1,0.32,1) both' }}
    >
      <CircleAlert aria-hidden className="mt-1 size-3.5 shrink-0 text-red" />
      <p className="min-w-0 flex-1 break-words">{message}</p>
      {onDismiss && (
        <IconButton
          aria-label={t('auto.d301bc12', '关闭提示')}
          className="-mr-1 size-6 rounded-chip hover:bg-surface hover:text-ink [&_svg]:size-3"
          onClick={onDismiss}
        >
          <X className="size-3" strokeWidth={2.2} />
        </IconButton>
      )}
    </div>
  );
}

function ContextIndicator({
  usage,
  onCompact,
}: {
  usage: ContextUsageView;
  /** 压缩上下文（试验功能「上下文策略」开启时才有）。 */
  onCompact?: () => void;
}) {
  const tone = usageTone(usage.percent);
  const color =
    tone === 'red' ? 'var(--red)' : tone === 'orange' ? 'var(--orange)' : 'var(--ink-2)';
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <IconButton
          aria-label={t('auto.ba08613d', '上下文占用')}
          title={t('auto.ba08613d', '上下文占用')}
        >
          <ProgressRing progress={(usage.percent ?? 0) / 100} size={18} tone={tone} />
        </IconButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="center"
          aria-label={t('auto.ba08613d', '上下文占用')}
          className="z-50 w-60 rounded-card bg-surface px-3 py-2.5 shadow-raised"
          side="top"
          sideOffset={6}
          style={{
            animation: 'pop-in 180ms cubic-bezier(0.23,1,0.32,1) both',
            transformOrigin: 'bottom center',
          }}
        >
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-13 font-medium text-ink">{t('auto.6fc38ef3', '上下文')}</span>
            <span className="text-xs tabular-nums text-ink-3">
              {usage.tokens === null
                ? '—'
                : `${usage.estimated ? t('auto.5890c084', '约 ') : ''}${formatTokens(usage.tokens)}`}{' '}
              / {formatTokens(usage.contextWindow)}
              {usage.percent !== null && ` (${usage.percent.toFixed(1).replace(/\.0$/, '')}%)`}
            </span>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-field">
            <div
              className="h-full rounded-full"
              style={{
                width: `${Math.min(100, usage.percent ?? 0)}%`,
                background: color,
                transition: 'width 400ms cubic-bezier(0.23,1,0.32,1)',
              }}
            />
          </div>
          {/* 按本会话累计显示（不是最近一轮）：单轮命中率受该轮是否新建缓存影响，波动大、看不出趋势。 */}
          <div className="mt-2 flex items-baseline justify-between gap-3">
            <span className="text-13 text-ink-2">{t('auto.13b61c5f', '缓存命中率')}</span>
            <span className="text-xs tabular-nums text-ink-3">{cacheHitRateText(usage)}</span>
          </div>
          {costText(usage) && (
            <div className="mt-1 flex items-baseline justify-between gap-3">
              <span className="text-13 text-ink-2">{t('auto.be3a8edf', '本会话花费')}</span>
              <span className="text-xs tabular-nums text-ink-3">{costText(usage)}</span>
            </div>
          )}
          {behaviorText(usage) && (
            <div className="mt-1 text-xs leading-relaxed text-ink-3">{behaviorText(usage)}</div>
          )}
          {onCompact && (
            <button
              className="mt-2 w-full rounded-control bg-field px-2 py-1 text-xs text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink"
              onClick={onCompact}
              type="button"
            >
              {t('auto.d36946e0', '压缩上下文')}
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** 授权档位图标：问号 = 每次都问，勾 = 该问才问，警告 = 一律放行。 */
const approvalModeIcon = {
  ask: ShieldQuestionMark,
  auto: ShieldCheck,
  always: ShieldAlert,
} satisfies Record<ApprovalMode, typeof ShieldCheck>;

/** AI 行为授权档位选择器：AI 动手之前要不要先问用户。
 *  档位只存在于会话快照里（WorkspaceChat.approvalMode）：切换后用主进程返回的新快照
 *  覆盖镜像缓存，组件不另存一份本地状态 —— 快照是唯一真相。 */
function ApprovalModePicker({ sessionId }: { sessionId: string }) {
  const [open, setOpen] = useState(false);
  const mode = useSessions(
    (state) => state.chats[sessionId]?.approvalMode ?? DEFAULT_APPROVAL_MODE,
  );
  const Icon = approvalModeIcon[mode];

  const select = async (next: ApprovalMode) => {
    const tiAgent = window.tiAgent;
    if (!tiAgent) return;
    setOpen(false);
    try {
      const snapshot = await tiAgent.session.setApprovalMode(sessionId, next);
      useSessions.getState().putChat(sessionId, snapshot);
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.switch, description: errorText(cause) });
    }
  };

  return (
    <Popover.Root onOpenChange={setOpen} open={open}>
      <Popover.Trigger asChild>
        <button
          aria-label={t('auto.38363f44', 'AI 行为授权')}
          className={cn(triggerButton, '@max-[220px]:px-1.5')}
          title={t('auto.ba7c4d48', 'AI 行为授权：{{0}}', { 0: APPROVAL_MODE_LABEL[mode] })}
          type="button"
        >
          <span className="truncate @max-[220px]:hidden">{APPROVAL_MODE_SHORT[mode]}</span>
          <Icon className="size-3.5 shrink-0" />
          <ChevronDown className="size-3 @max-[220px]:hidden" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          className={cn('z-50 w-72', menuPanel)}
          side="bottom"
          sideOffset={6}
          style={{
            animation: 'pop-in 180ms cubic-bezier(0.23,1,0.32,1) both',
            transformOrigin: 'top center',
          }}
        >
          <ul
            aria-label={t('auto.d8859d3f', 'AI 行为授权档位')}
            className="grid gap-0.5"
            role="radiogroup"
          >
            {APPROVAL_MODES.map((item) => {
              const ItemIcon = approvalModeIcon[item];
              const current = item === mode;
              return (
                <li key={item}>
                  <button
                    aria-checked={current}
                    className={cn(
                      'flex w-full items-start gap-2 rounded-chip px-2 py-1.5 text-left transition-colors',
                      current
                        ? 'bg-hover font-medium text-ink'
                        : 'text-ink-2 hover:bg-hover hover:text-ink',
                    )}
                    onClick={() => void select(item)}
                    role="radio"
                    type="button"
                  >
                    <ItemIcon className="mt-0.5 size-3.5 shrink-0 text-ink-3" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-13">{APPROVAL_MODE_LABEL[item]}</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-ink-3">
                        {APPROVAL_MODE_DESCRIPTION[item]}
                      </span>
                    </span>
                    {current && (
                      <Check className="mt-0.5 size-3 shrink-0 text-ink" strokeWidth={2.5} />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
