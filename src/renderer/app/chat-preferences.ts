// 聊天的显示偏好：流式输出开关。
//
// 回复每来一点就要重渲一次 markdown（内容在变，没法复用旧结果），界面会跟着抖。
// 关掉流式输出，回复完成时一次性显示最终结果 —— 长代码生成时界面稳得多。
import { create } from 'zustand';

const storageKey = 'ti-agent.chat.stream-output';

function read(): boolean {
  if (typeof localStorage === 'undefined') return true;
  const stored = localStorage.getItem(storageKey);
  return stored === null ? true : stored === 'true';
}

interface ChatPreferencesState {
  /** 流式输出：关掉后界面只在回复完成时显示最终结果。 */
  streamOutput: boolean;
  setStreamOutput: (value: boolean) => void;
}

export const useChatPreferences = create<ChatPreferencesState>((set) => ({
  streamOutput: read(),
  setStreamOutput: (value) => {
    try {
      localStorage.setItem(storageKey, String(value));
    } catch {
      // localStorage 不可用时只保留内存值。
    }
    set({ streamOutput: value });
  },
}));
