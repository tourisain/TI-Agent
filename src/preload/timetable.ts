import type { CalendarEventInput, TimetableApi, TimetableImportInput } from '../shared/api';
import { invoke } from './lib';

export const timetable = {
  getState: (semester?: string) => invoke('timetable:get-state', semester),
  listLessons: (semester?: string) => invoke('timetable:list-lessons', semester),
  listEvents: (startAt: string, endAt: string) => invoke('timetable:list-events', startAt, endAt),
  createEvent: (input: CalendarEventInput) => invoke('timetable:create-event', input),
  deleteEvent: (id: number) => invoke('timetable:delete-event', id),
  setSemesterStart: (semester: string, value: string) =>
    invoke('timetable:set-semester-start', semester, value),
  importLessons: (input: TimetableImportInput) => invoke('timetable:import', input),
} satisfies TimetableApi;
