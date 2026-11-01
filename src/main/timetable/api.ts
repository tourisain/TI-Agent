import { z } from 'zod';
import {
  calendarEventColors,
  type CalendarEvent,
  type TimetableLesson,
  type TimetableState,
} from '../../shared/api';
import { getDatabase } from '../database';
import { lessonOccurrences } from '../../shared/schedule';

const semesterSchema = z.string().regex(/^\d{4}-\d{4}-[123]$/);
const dateTimeSchema = z.string().datetime();
const calendarEventSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    startAt: dateTimeSchema,
    endAt: dateTimeSchema,
    location: z.string().trim().max(120).optional(),
    color: z.enum(calendarEventColors).optional(),
  })
  .refine(
    (event) => new Date(event.endAt).getTime() > new Date(event.startAt).getTime(),
    '结束时间必须晚于开始时间',
  );

type LessonRow = {
  id: number;
  semester: string;
  course_code: string;
  course_name: string;
  class_name: string | null;
  teacher: string | null;
  campus: string | null;
  classroom: string | null;
  weekday: number;
  start_period: number;
  end_period: number;
  periods_text: string;
  weeks_text: string;
  week_numbers: string;
  credits: number | null;
  note: string | null;
};

type CalendarEventRow = {
  id: number;
  title: string;
  start_at: string;
  end_at: string;
  location: string | null;
  color: string | null;
};

function mapEvent(row: CalendarEventRow): CalendarEvent {
  const stored = row.color;
  return {
    id: row.id,
    title: row.title,
    startAt: row.start_at,
    endAt: row.end_at,
    location: row.location,
    // 旧缓存或异常值回退为无色，渲染时按中性色处理。
    color:
      stored && (calendarEventColors as readonly string[]).includes(stored)
        ? (stored as CalendarEvent['color'])
        : null,
  };
}

export function parseSemesterStart(values: readonly unknown[] | undefined): string | null {
  const dates = (values ?? [])
    .flatMap((value) => {
      const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
      return text.match(/20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}/g) ?? [];
    })
    .map((value) => {
      const [year, month, day] = value.split(/[-/.]/).map(Number);
      if (!year || !month || !day) return null;
      const date = new Date(year, month - 1, day);
      if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day)
        return null;
      return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day
        .toString()
        .padStart(2, '0')}`;
    })
    .filter((value): value is string => value !== null)
    .sort();
  return dates[0] ?? null;
}

export function currentSemester(now = new Date()): string {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  if (month >= 9) return `${year}-${year + 1}-1`;
  if (month <= 2) return `${year - 1}-${year}-1`;
  if (month <= 7) return `${year - 1}-${year}-2`;
  return `${year - 1}-${year}-3`;
}

function syncRow(
  semester: string,
): { last_synced_at: string; semester_start: string | null } | undefined {
  return getDatabase()
    .prepare('SELECT last_synced_at, semester_start FROM timetable_sync WHERE semester = ?')
    .get(semester) as { last_synced_at: string; semester_start: string | null } | undefined;
}

export function resolveSemester(requested: unknown): string {
  return requested === undefined ? currentSemester() : semesterSchema.parse(requested);
}

export function parseWeekNumbers(value: string | undefined): number[] {
  if (!value) return [];
  const odd = /单/.test(value);
  const even = /双/.test(value);
  const result = new Set<number>();
  for (const part of value.replace(/[周()（）单双]/g, '').split(/[,，、]/)) {
    const numbers = part.match(/\d+/g)?.map(Number) ?? [];
    if (numbers.length === 0) continue;
    const start = numbers[0]!;
    const end = numbers[1] ?? start;
    for (let week = start; week <= end && week <= 30; week += 1) {
      if ((odd && week % 2 === 0) || (even && week % 2 === 1)) continue;
      result.add(week);
    }
  }
  return [...result].sort((a, b) => a - b);
}

function mapRow(row: LessonRow): TimetableLesson {
  let weekNumbers: number[] = [];
  try {
    const parsed: unknown = JSON.parse(row.week_numbers);
    if (Array.isArray(parsed))
      weekNumbers = parsed.filter((week): week is number => Number.isInteger(week));
  } catch {
    // Keep the cached lesson visible even if a future schema changes the stored value.
  }
  return {
    id: row.id,
    semester: row.semester,
    courseCode: row.course_code,
    courseName: row.course_name,
    className: row.class_name,
    teacher: row.teacher,
    campus: row.campus,
    classroom: row.classroom,
    weekday: row.weekday,
    startPeriod: row.start_period,
    endPeriod: row.end_period,
    periodsText: row.periods_text,
    weeksText: row.weeks_text,
    weekNumbers,
    credits: row.credits,
    note: row.note,
  };
}

export function listLessons(semester: string): TimetableLesson[] {
  const rows = getDatabase()
    .prepare(
      `SELECT * FROM timetable_lessons WHERE semester = ?
       ORDER BY weekday, start_period, course_name`,
    )
    .all(semester) as LessonRow[];
  return rows.map(mapRow);
}

export const scheduleQuerySchema = z
  .object({
    semester: semesterSchema.optional(),
    startAt: z.string().datetime(),
    endAt: z.string().datetime(),
  })
  .strict()
  .refine(
    (value) =>
      Date.parse(value.endAt) > Date.parse(value.startAt) &&
      Date.parse(value.endAt) - Date.parse(value.startAt) <= 366 * 86400000,
    '查询范围必须为正数且不超过一年',
  );

export function querySchedule(input: unknown) {
  const args = scheduleQuerySchema.parse(input);
  const semester = args.semester ?? currentSemester();
  const row = syncRow(semester);
  const courses = lessonOccurrences(
    listLessons(semester),
    row?.semester_start ?? null,
    args.startAt,
    args.endAt,
  );
  const events = listCalendarEvents(args.startAt, args.endAt).map((event) => ({
    ...event,
    source: 'event' as const,
  }));
  const warnings = [...courses.warnings];
  if (!row?.last_synced_at) warnings.push('该学期课表尚未同步');
  return {
    semester,
    timezone: 'Asia/Shanghai',
    items: [...courses.items, ...events].sort((a, b) => a.startAt.localeCompare(b.startAt)),
    coverage: {
      courseSyncedAt: row?.last_synced_at || null,
      complete: warnings.length === 0,
      warnings,
    },
  };
}

export function listCalendarEvents(startValue: unknown, endValue: unknown) {
  const startAt = dateTimeSchema.parse(startValue);
  const endAt = dateTimeSchema.parse(endValue);
  return (
    getDatabase()
      .prepare(
        `SELECT id, title, start_at, end_at, location, color FROM calendar_events
         WHERE end_at > ? AND start_at < ? ORDER BY start_at`,
      )
      .all(startAt, endAt) as CalendarEventRow[]
  ).map(mapEvent);
}

export function createCalendarEvent(input: unknown) {
  const event = calendarEventSchema.parse(input);
  const result = getDatabase()
    .prepare(
      `INSERT INTO calendar_events (title, start_at, end_at, location, color, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      event.title,
      event.startAt,
      event.endAt,
      event.location || null,
      event.color || null,
      new Date().toISOString(),
    );
  return mapEvent({
    id: Number(result.lastInsertRowid),
    title: event.title,
    start_at: event.startAt,
    end_at: event.endAt,
    location: event.location || null,
    color: event.color || null,
  });
}

export function deleteCalendarEvent(id: unknown) {
  // 只删自建事件；课程在 timetable_lessons 表，不经此入口。
  const eventId = z.number().int().positive().parse(id);
  getDatabase().prepare('DELETE FROM calendar_events WHERE id = ?').run(eventId);
}

/** calendar_events 表只读视图；不存在返回 null。 */
export function getCalendarEvent(idInput: unknown): CalendarEvent | null {
  const id = z.number().int().positive().parse(idInput);
  const row = getDatabase()
    .prepare(
      'SELECT id, title, start_at, end_at, location, color FROM calendar_events WHERE id = ?',
    )
    .get(id) as CalendarEventRow | undefined;
  return row ? mapEvent(row) : null;
}

export function getTimetableState(requested?: unknown): TimetableState {
  const semester = resolveSemester(requested);
  const row = syncRow(semester);
  return {
    semester,
    lastSyncedAt: row?.last_synced_at || null,
    semesterStart: row?.semester_start ?? null,
  };
}

export function setSemesterStart(requested: unknown, value: unknown) {
  const semester = semesterSchema.parse(requested);
  // 手动补设学期日期时可能还没有同步记录，先落到空串以满足 NOT NULL。
  getDatabase()
    .prepare(
      `INSERT INTO timetable_sync (semester, last_synced_at, semester_start) VALUES (?, '', ?)
       ON CONFLICT(semester) DO UPDATE SET semester_start = excluded.semester_start`,
    )
    .run(
      semester,
      z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .parse(value),
    );
}
