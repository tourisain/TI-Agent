// 课表导入：用户粘贴文本或上传课表截图，识别成课程条目写入本机数据库。
// 已接入大模型时优先交给模型识别（文本与图片都支持），否则走本地规则解析。
import { getDatabase } from '../database';
import { usableLlmProviders } from '../agent/providers';
import type { TimetableImportResult, TimetableLessonInput } from '../../shared/timetable';

const WEEKDAY_CHARS: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 7,
  天: 7,
};

const MODEL_PROMPT = `你是课表识别助手。用户会给出课表文本或课表截图，请把其中每一门课提取成 JSON 数组。
每个元素包含这些字段：
courseName 课程名（必填）、courseCode 课程代码、className 班级、teacher 教师、campus 校区、classroom 教室、
weekday 星期几（1=周一，7=周日）、startPeriod 起始节次、endPeriod 结束节次、periodsText 节次原文、
weeksText 周次原文、weekNumbers 周次数组（如 [1,2,3]）、credits 学分、note 备注。
没有的字段用 null。只输出 JSON 数组，不要任何解释文字。`;

/** 从一行文本里认出课程；认不出返回 null。 */
function parseLine(line: string): TimetableLessonInput | null {
  const day = /周\s*([一二三四五六日天]|[1-7])/.exec(line);
  const periods = /第?\s*(\d{1,2})\s*[-~－–]\s*(\d{1,2})\s*节?/.exec(line);
  if (!day || !periods) return null;
  const weekday = WEEKDAY_CHARS[day[1]!] ?? Number(day[1]);
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) return null;
  const startPeriod = Number(periods[1]);
  const endPeriod = Number(periods[2]);
  if (!Number.isInteger(startPeriod) || !Number.isInteger(endPeriod)) return null;
  if (startPeriod < 1 || endPeriod > 20 || endPeriod < startPeriod) return null;

  const weeks = /(\d{1,2})\s*[-~－–]\s*(\d{1,2})\s*周/.exec(line);
  const weekNumbers: number[] = [];
  if (weeks) {
    const from = Number(weeks[1]);
    const to = Number(weeks[2]);
    for (let week = from; week <= to && week - from < 60; week++) weekNumbers.push(week);
  }

  // 课程名：第一个时间标记（周次/星期/节次）之前的部分。
  const nameEnd = line.search(
    /第?\s*\d{1,2}\s*[-~－–]\s*\d{1,2}\s*节?|周\s*[一二三四五六日天1-7]|\d{1,2}\s*[-~－–]\s*\d{1,2}\s*周/,
  );
  const courseName = (nameEnd === -1 ? line : line.slice(0, nameEnd))
    .trim()
    .replace(/[，,、;；]+$/, '');
  if (!courseName) return null;

  // 地点：节次标记之后剩下的文本。
  const locationEnd = line.indexOf(periods[0]);
  const classroom =
    line
      .slice(locationEnd + periods[0].length)
      .trim()
      .replace(/^[，,、:：\s]+/, '') || null;

  return {
    courseCode: '',
    courseName,
    className: null,
    teacher: null,
    campus: null,
    classroom,
    weekday,
    startPeriod,
    endPeriod,
    periodsText: periods[0].trim(),
    weeksText: weeks ? weeks[0].trim() : '',
    weekNumbers,
    credits: null,
    note: null,
  };
}

/** 本地规则解析：每行一门课，形如「高等数学 1-16周 周一 第1-2节 教三 201」。 */
export function parseScheduleText(text: string): TimetableLessonInput[] {
  const lessons: TimetableLessonInput[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const lesson = parseLine(line);
    if (lesson) lessons.push(lesson);
  }
  return lessons;
}

function normalizeModelLessons(value: unknown): TimetableLessonInput[] {
  if (!Array.isArray(value)) return [];
  const lessons: TimetableLessonInput[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const courseName = typeof item.courseName === 'string' ? item.courseName.trim() : '';
    const weekday = Number(item.weekday);
    const startPeriod = Number(item.startPeriod);
    const endPeriod = Number(item.endPeriod);
    if (!courseName) continue;
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) continue;
    if (!Number.isInteger(startPeriod) || !Number.isInteger(endPeriod)) continue;
    if (startPeriod < 1 || endPeriod < startPeriod) continue;
    const text = (value: unknown) =>
      typeof value === 'string' && value.trim() ? value.trim() : null;
    const weekNumbers = Array.isArray(item.weekNumbers)
      ? item.weekNumbers.map(Number).filter((week) => Number.isInteger(week) && week > 0)
      : [];
    lessons.push({
      courseCode: typeof item.courseCode === 'string' ? item.courseCode.trim() : '',
      courseName,
      className: text(item.className),
      teacher: text(item.teacher),
      campus: text(item.campus),
      classroom: text(item.classroom),
      weekday,
      startPeriod,
      endPeriod,
      periodsText: text(item.periodsText) ?? `${startPeriod}-${endPeriod}`,
      weeksText: text(item.weeksText) ?? '',
      weekNumbers,
      credits: Number.isFinite(Number(item.credits)) ? Number(item.credits) : null,
      note: text(item.note),
    });
  }
  return lessons;
}

/** 交给已接入的大模型识别；没有可用模型或模型出错时返回 null。 */
async function extractByModel(
  text: string | undefined,
  image: string | undefined,
): Promise<TimetableLessonInput[] | null> {
  const provider = usableLlmProviders()[0];
  if (!provider) return null;
  const model = provider.models[0];
  if (!model) return null;
  const parts: unknown[] = [{ type: 'text', text: text ?? '请识别这张课表截图。' }];
  if (image) parts.push({ type: 'image_url', image_url: { url: image } });
  const response = await fetch(`${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${provider.apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: MODEL_PROMPT },
        { role: 'user', content: parts },
      ],
      temperature: 0,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const answer = payload.choices?.[0]?.message?.content;
  if (!answer) return null;
  const match = /\[[\s\S]*\]/.exec(answer);
  if (!match) return null;
  try {
    return normalizeModelLessons(JSON.parse(match[0]));
  } catch {
    return null;
  }
}

/** 导入入口：优先交给已接入的大模型识别，识别不到再回退本地规则。 */
export async function importLessons(
  semester: string,
  input: { text?: string; image?: string },
): Promise<TimetableImportResult> {
  try {
    let lessons = await extractByModel(input.text, input.image);
    let source: 'local' | 'model' = 'model';
    if (!lessons || lessons.length === 0) {
      lessons = input.text ? parseScheduleText(input.text) : [];
      source = 'local';
    }
    if (lessons.length === 0)
      return {
        ok: false,
        error: '没有识别出课程：请确认内容里包含「周几」与「第几节-第几节」',
        imported: 0,
        source,
      };
    return { ok: true, imported: writeLessons(semester, lessons), source };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      imported: 0,
      source: 'local',
    };
  }
}

/** 写入课程：同学期先清空再写，避免与旧数据混排。 */
export function writeLessons(semester: string, lessons: TimetableLessonInput[]): number {
  const db = getDatabase();
  const insert = db.prepare(
    `INSERT INTO timetable_lessons
     (semester, source_id, course_code, course_name, class_name, teacher, campus, classroom,
      weekday, start_period, end_period, periods_text, weeks_text, week_numbers, credits, note)
     VALUES (@semester, @sourceId, @courseCode, @courseName, @className, @teacher, @campus,
      @classroom, @weekday, @startPeriod, @endPeriod, @periodsText, @weeksText, @weekNumbers,
      @credits, @note)`,
  );
  db.transaction(() => {
    db.prepare('DELETE FROM timetable_lessons WHERE semester = ?').run(semester);
    for (const [index, lesson] of lessons.entries()) {
      insert.run({
        semester,
        sourceId: `import-${index}-${lesson.courseName}`,
        courseCode: lesson.courseCode,
        courseName: lesson.courseName,
        className: lesson.className,
        teacher: lesson.teacher,
        campus: lesson.campus,
        classroom: lesson.classroom,
        weekday: lesson.weekday,
        startPeriod: lesson.startPeriod,
        endPeriod: lesson.endPeriod,
        periodsText: lesson.periodsText,
        weeksText: lesson.weeksText,
        weekNumbers: JSON.stringify(lesson.weekNumbers),
        credits: lesson.credits,
        note: lesson.note,
      });
    }
    db.prepare(
      `INSERT INTO timetable_sync (semester, last_synced_at, semester_start) VALUES (?, ?, NULL)
       ON CONFLICT(semester) DO UPDATE SET last_synced_at = excluded.last_synced_at`,
    ).run(semester, new Date().toISOString());
  })();
  return lessons.length;
}
