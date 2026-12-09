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
  // 每个通道都校验调用来源：create-event 与 import 会写库，delete-event 不可逆，
  // 其余能读课表与日程。来源校验与其它模块一致，只认主 frame。
  ipcMain.handle('timetable:get-state', (event, requested?: unknown) => {
    checkWorkspaceSender(event);
    return getTimetableState(requested);
  });
  ipcMain.handle('timetable:list-lessons', (event, requested?: unknown) => {
    checkWorkspaceSender(event);
    return listLessons(resolveSemester(requested));
  });
  ipcMain.handle('timetable:list-events', (event, startValue: unknown, endValue: unknown) => {
    checkWorkspaceSender(event);
    return listCalendarEvents(startValue, endValue);
  });
  ipcMain.handle('timetable:create-event', (event, input: unknown) => {
    checkWorkspaceSender(event);
    return createCalendarEvent(input);
  });
  ipcMain.handle('timetable:delete-event', (event, id: unknown) => {
    checkWorkspaceSender(event);
    deleteCalendarEvent(id);
  });
  ipcMain.handle('timetable:set-semester-start', (event, requested?: unknown, value?: unknown) => {
    checkWorkspaceSender(event);
    return setSemesterStart(requested, value);
  });
  ipcMain.handle('timetable:import', async (event, input: unknown) => {
    checkWorkspaceSender(event);
    const parsed = importSchema.parse(input ?? {});
    return importLessons(resolveSemester(parsed.semester), {
      ...(parsed.text === undefined ? {} : { text: parsed.text }),
      ...(parsed.image === undefined ? {} : { image: parsed.image }),
    });
  });
}
