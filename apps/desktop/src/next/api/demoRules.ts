import { addMinutes, diffDays } from "../sheet/dates";
import { MAX_REMIND_MINUTES, MAX_REMINDERS } from "../sheet/remind";
import type { EventState, Schedule, TodoKind } from "./types";

/**
 * 示例数据照着 core 的规则算一遍（023 ADDED-2 到 ADDED-11），用同一组用例核对，见 demoRules.test.ts。
 * 只给示例数据源用：界面上的逾期和日程状态一律读后端给的，不要引用这里。
 */

/** 本地的日期和钟点 HH:MM */
export interface Moment {
  day: string;
  time: string;
}

/** 到期那一分钟不算逾期，过了才算；只有日期的过了当天才算。 */
export function overdueOf({ end }: Schedule, now: Moment): { is_overdue: boolean; overdue_days: number } {
  if (!end?.day) return { is_overdue: false, overdue_days: 0 };
  const overdue_days = Math.max(0, diffDays(end.day, now.day));
  const passed = end.day === now.day && end.time !== null && now.time > end.time;
  return { is_overdue: overdue_days > 0 || passed, overdue_days };
}

export function eventStateOf({ start, end, all_day }: Schedule, now: Moment): EventState {
  if (all_day) {
    if (now.day < start!.day!) return "upcoming";
    return now.day > end!.day! ? "ended" : "ongoing";
  }
  const at = `${now.day} ${now.time}`;
  if (at < `${start!.day} ${start!.time}`) return "upcoming";
  return at < `${end!.day} ${end!.time}` ? "ongoing" : "ended";
}

/** 按类型校验时间；待办只写了开始的当作到期，日程没写结束的补上。 */
export function checkSchedule(kind: TodoKind, schedule: Schedule, child: boolean): Schedule {
  const { start, end, all_day } = schedule;
  if (kind === "todo") {
    if (start && end) throw new Error("起止都有的是日程");
    if (all_day) throw new Error("待办没有全天");
    const due = end ?? start;
    if (due?.time && !due.day && !child) throw new Error("到期时间要有日期");
    return { start: null, end: due && { day: due.day, time: due.time }, all_day: false };
  }
  if (!start?.day) throw new Error("日程要填开始时间");
  const { day, time } = start;
  if (all_day) {
    const last = end?.day ?? day;
    if (time || end?.time) throw new Error("全天的日程不写钟点");
    if (last < day) throw new Error("结束日期不能早于开始日期");
    return { start: { day, time: null }, end: { day: last, time: null }, all_day: true };
  }
  if (!time) throw new Error("日程要填开始的钟点，或者设成全天");
  const until = end ?? addMinutes(day, time, 60);
  if (!until.day || !until.time) throw new Error("日程的结束要有日期和钟点");
  if (`${until.day} ${until.time}` <= `${day} ${time}`) throw new Error("结束要晚于开始");
  return { start: { day, time }, end: { day: until.day, time: until.time }, all_day: false };
}

export function checkReminders(reminders: readonly number[]): number[] {
  const list = [...new Set(reminders)].sort((a, b) => a - b);
  if (list.some((m) => !Number.isInteger(m) || m < 0 || m > MAX_REMIND_MINUTES)) throw new Error("提醒的分钟数不对");
  if (list.length > MAX_REMINDERS) throw new Error(`最多 ${MAX_REMINDERS} 个提醒`);
  return list;
}

export function checkColor(kind: TodoKind, color: string): string {
  if (kind === "todo") throw new Error("只有日程有颜色");
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error("颜色要写成 #RRGGBB");
  return color.toUpperCase();
}
