import { ipcMain } from 'electron';
import { z } from 'zod';
import { checkWorkspaceSender } from '../ipc';
import { listTasks, removeTask, saveTask, setTaskEnabled } from './store';

const id = z.string().min(1);

export function registerTasksIpc(): void {
  ipcMain.handle('tasks:list', () => listTasks());
  ipcMain.handle('tasks:save', (event, input: unknown) => {
    checkWorkspaceSender(event);
    return saveTask(input);
  });
  ipcMain.handle('tasks:remove', (event, taskId: unknown) => {
    checkWorkspaceSender(event);
    removeTask(id.parse(taskId));
  });
  ipcMain.handle('tasks:set-enabled', (event, taskId: unknown, enabled: unknown) => {
    checkWorkspaceSender(event);
    return setTaskEnabled(id.parse(taskId), z.boolean().parse(enabled));
  });
}
