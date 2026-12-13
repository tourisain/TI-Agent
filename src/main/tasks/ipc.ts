import { ipcMain } from 'electron';
import { z } from 'zod';
import { checkWorkspaceSender } from '../ipc';
import { runTaskNow } from './scheduler';
import { listTasks, removeTask, renameTask, saveTask, setTaskEnabled } from './store';

const id = z.string().min(1);

export function registerTasksIpc(): void {
  ipcMain.handle('tasks:list', (event) => {
    checkWorkspaceSender(event);
    return listTasks();
  });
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
  ipcMain.handle('tasks:rename', (event, taskId: unknown, name: unknown) => {
    checkWorkspaceSender(event);
    return renameTask(id.parse(taskId), z.string().parse(name));
  });
  ipcMain.handle('tasks:run-now', (event, taskId: unknown) => {
    checkWorkspaceSender(event);
    return runTaskNow(id.parse(taskId));
  });
}
