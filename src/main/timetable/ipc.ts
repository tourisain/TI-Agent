import {
  setSemesterStart,
  getTimetableState,
  resolveSemester,
  listLessons,
  listCalendarEvents,
  createCalendarEvent,
  deleteCalendarEvent,
} from './api';
import { importLessons } from './import';
import { ipcMain } from 'electron';
import { z } from 'zod';
import { checkWorkspaceSender } from '../ipc';

const importSchema = z
  .object({
    semester: z.string().max(64).optional(),
    text: z.string().max(20000).optional(),
    // 课表截图的 data URL；主进程不落盘，直接交给模型识别。
    image: z.string().max(20_000_000).optional(),
  })
  .strict();

export function registerTimetableIpc(): void {
  ipcMain.handle('timetable:get-state', async (_event, requested?: unknown) =>
    getTimetableState(requested),
  );
  ipcMain.handle('timetable:list-lessons', (_event, requested?: unknown) =>
    listLessons(resolveSemester(requested)),
  );
  ipcMain.handle('timetable:list-events', (_event, startValue: unknown, endValue: unknown) =>
    listCalendarEvents(startValue, endValue),
  );
  ipcMain.handle('timetable:create-event', (_event, input: unknown) => createCalendarEvent(input));
  ipcMain.handle('timetable:delete-event', (event, id: unknown) => {
    // 删除不可逆，除 zod 校验外再校验调用来源须为主 frame。
    checkWorkspaceSender(event);
    deleteCalendarEvent(id);
  });
  ipcMain.handle('timetable:set-semester-start', (_event, requested?: unknown, value?: unknown) =>
    setSemesterStart(requested, value),
  );
  ipcMain.handle('timetable:import', async (_event, input: unknown) => {
    const parsed = importSchema.parse(input ?? {});
    return importLessons(resolveSemester(parsed.semester), {
      ...(parsed.text === undefined ? {} : { text: parsed.text }),
      ...(parsed.image === undefined ? {} : { image: parsed.image }),
    });
  });
}
