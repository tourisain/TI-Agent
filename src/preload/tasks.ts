import type { TaskSaveInput, TasksApi } from '../shared/api';
import { invoke, on } from './lib';

export const tasks = {
  list: () => invoke('tasks:list'),
  save: (input: TaskSaveInput) => invoke('tasks:save', input),
  remove: (id: string) => invoke('tasks:remove', id),
  setEnabled: (id: string, enabled: boolean) => invoke('tasks:set-enabled', id, enabled),
  onChanged: (listener: () => void) => on('tasks:changed', listener),
} satisfies TasksApi;
