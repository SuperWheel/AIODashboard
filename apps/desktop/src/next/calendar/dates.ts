import { addDays, formatShortDay, monthOf, weekdayIndex } from "../model/day";

export const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

export function addMonths(month: string, n: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  const year = String(Math.floor(index / 12)).padStart(4, "0");
  return `${year}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** 覆盖整个月的若干整周，周一开头，首尾带上邻月的日子。 */
export function monthGrid(month: string): string[] {
  const first = `${month}-01`;
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const start = addDays(first, -weekdayIndex(first));
  const count = weekdayIndex(first) + Number(last.slice(8));
  return Array.from({ length: Math.ceil(count / 7) * 7 }, (_, i) => addDays(start, i));
}

export function weekdayLabel(day: string): string {
  return `周${WEEKDAYS[weekdayIndex(day)]}`;
}

/** 「12月27日 周日」 */
export function dayTitle(day: string): string {
  return `${formatShortDay(day)} ${weekdayLabel(day)}`;
}

/** 「2026/12」 */
export function monthTitle(month: string): string {
  return month.replace("-", "/");
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** 特殊日右边那句：「今天」「明天」「5 天后」「3 天前」 */
export function distanceLabel(today: string, day: string): string {
  const n = daysBetween(today, day);
  if (n === 0) return "今天";
  if (n === 1) return "明天";
  return n > 0 ? `${n} 天后` : `${-n} 天前`;
}

export interface Cursor {
  month: string;
  selected: string;
}

/**
 * 左右滑一次之后看哪个月、选中哪天。
 * 单周换周，选中的日子跟着走到同一个星期几；另外两档换月，选中今天或 1 号，清单始终和眼前的月份对得上。
 */
export function pageCursor(cursor: Cursor, byWeek: boolean, step: -1 | 1, today: string): Cursor {
  if (byWeek) {
    const selected = addDays(cursor.selected, step * 7);
    return { month: monthOf(selected), selected };
  }
  const month = addMonths(cursor.month, step);
  return { month, selected: monthOf(today) === month ? today : `${month}-01` };
}
