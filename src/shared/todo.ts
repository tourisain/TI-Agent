import type { CalendarEventColor } from './timetable';

export type TodoStatus = 'pending' | 'completed';
export interface TodoItem {
  id: string;
  title: string;
  notes: string;
  dueAt: string | null;
  status: TodoStatus;
  readAt: string | null;
  createdAt: string;
  /** 开启后在日历（周/月视图）中按截止时间显示。 */
  calendar?: boolean;
  /** 写入日历时的候选色；未选时渲染回退石墨色。 */
  color?: CalendarEventColor;
}
export interface TodoState {
  items: TodoItem[];
}
export interface TodoSaveInput {
  id?: string;
  title: string;
  notes?: string;
  dueAt?: string | null;
  completed?: boolean;
  calendar?: boolean;
  color?: CalendarEventColor;
}
export interface TodoApi {
  getState(): Promise<TodoState>;
  save(input: TodoSaveInput): Promise<TodoState>;
  remove(id: string): Promise<TodoState>;
  markRead(id: string): Promise<TodoState>;
  onUpdate(listener: (state: TodoState) => void): () => void;
}

export const todoStatusLabels: Record<TodoStatus, string> = {
  pending: '未完成',
  completed: '已完成',
};

export function todoCompleted(status: TodoStatus): boolean {
  return status === 'completed';
}
