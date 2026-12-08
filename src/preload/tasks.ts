import type { TaskSaveInput, TasksApi } from '../shared/api';
import { invoke, on } from './lib';

export const tasks = {
  list: () => invoke('tasks:list'),
  save: (input: TaskSaveInput) => invoke('tasks:save', input),
  remove: (id: string) => invoke('tasks:remove', id),
  setEnabled: (id: string, enabled: boolean) => invoke('tasks:set-enabled', id, enabled),
  rename: (id: string, name: string) => invoke('tasks:rename', id, name),
  runNow: (id: string) => invoke('tasks:run-now', id),
  onChanged: (listener: () => void) => on('tasks:changed', listener),
} satisfies TasksApi;
