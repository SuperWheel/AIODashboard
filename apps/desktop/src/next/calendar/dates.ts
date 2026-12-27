import {
  addDays, formatShortDay, formatWeekday, monthOf, weekColumn, type WeekStart,
} from "../model/day";

export const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

export function addMonths(month: string, n: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  const year = String(Math.floor(index / 12)).padStart(4, "0");
  return `${year}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** 覆盖整个月的若干整周，每周从 weekStart 开头，首尾带上邻月的日子。 */
export function monthGrid(month: string, weekStart: WeekStart = 0): string[] {
  const first = `${month}-01`;
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const lead = weekColumn(first, weekStart);
  const start = addDays(first, -lead);
  const count = lead + Number(last.slice(8));
  return Array.from({ length: Math.ceil(count / 7) * 7 }, (_, i) => addDays(start, i));
}

/** 「12月27日 周日」 */
export function dayTitle(day: string): string {
  return `${formatShortDay(day)} ${formatWeekday(day)}`;
}

/** 「2026/12」 */
export function monthTitle(month: string): string {
  return month.replace("-", "/");
}

export interface Cursor {
  month: string;
  selected: string;
}

function gridPage(cursor: Cursor, days: string[]) {
  const weekIndex = Math.max(0, Math.floor(days.indexOf(cursor.selected) / 7));
  return { cursor, days, weekIndex, weekKey: days[weekIndex * 7] };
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

/** 周视图也按三个月读数据，跨月时相邻两页可以共用同一张月历。 */
export function calendarPages(cursor: Cursor, weekly: boolean, today: string, weekStart: WeekStart) {
  const before = monthGrid(addMonths(cursor.month, -1), weekStart);
  const days = monthGrid(cursor.month, weekStart);
  const after = monthGrid(addMonths(cursor.month, 1), weekStart);
  const neighbor = (step: -1 | 1) => {
    const target = pageCursor(cursor, weekly, step, today);
    return gridPage(target, target.month === cursor.month ? days : target.month < cursor.month ? before : after);
  };
  return {
    current: gridPage(cursor, days),
    prev: neighbor(-1),
    next: neighbor(1),
    from: before[0],
    to: after[after.length - 1],
  };
}
