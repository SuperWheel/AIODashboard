const weekdays = "一二三四五六日";

function twoDigits(n: number): string {
  return String(n).padStart(2, "0");
}

export function localDay(now: Date): string {
  const year = String(now.getFullYear()).padStart(4, "0");
  return `${year}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
}

export function localTime(now: Date): string {
  return `${twoDigits(now.getHours())}:${twoDigits(now.getMinutes())}`;
}

// 逻辑日没有时区，借用 UTC 日历可避开夏令时切换。
function calendarDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

export function addDays(day: string, n: number): string {
  const date = calendarDate(day);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}

export function weekdayIndex(day: string): number {
  return (calendarDate(day).getUTCDay() + 6) % 7;
}

/** 每周第一天：0 是周一，6 是周日，和 weekdayIndex 同一套编号。 */
export type WeekStart = 0 | 6;

/** 从每周第一天算起，这一天排在第几列。 */
export function weekColumn(day: string, weekStart: WeekStart): number {
  return (weekdayIndex(day) - weekStart + 7) % 7;
}

export function weekdayOrder(weekStart: WeekStart): number[] {
  return Array.from({ length: 7 }, (_, i) => (i + weekStart) % 7);
}

export function monthOf(day: string): string {
  return day.slice(0, 7);
}

export function formatDateLine(now: Date): string {
  const day = localDay(now);
  return `${formatShortDay(day)} · 星期${weekdays[weekdayIndex(day)]}`;
}

export function formatWeekday(day: string): string {
  return `周${weekdays[weekdayIndex(day)]}`;
}

export function formatShortDay(day: string): string {
  return `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;
}

export function formatCreatedDay(iso: string): string {
  const timestamp = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;
  if (!timestamp.test(iso)) return "";
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return "";
  // Date 会把不存在的 2 月 29 日自动进位到 3 月。
  const day = iso.slice(0, 10);
  if (addDays(day, 0) !== day) return "";
  return formatShortDay(localDay(instant));
}

/** 到下一个整分还有几毫秒。 */
export function msToNextMinute(now: Date): number {
  return 60_000 - now.getSeconds() * 1_000 - now.getMilliseconds();
}

/** 第几分钟。变了就是过了一个整分，到点会变的状态要重读一次。 */
export function minuteOf(now: Date): number {
  return Math.floor(now.getTime() / 60_000);
}
