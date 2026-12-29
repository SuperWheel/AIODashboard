import type { Schedule } from "../api/types";
import { addDays, formatShortDay, formatWeekday, monthOf } from "./day";

export const NO_SCHEDULE: Schedule = { start: null, end: null, all_day: false };

/** 待办的时间：到期日期，钟点可以不填。 */
export const dueAt = (day: string, time: string | null = null): Schedule => ({
  start: null, end: { day, time }, all_day: false,
});

const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

function clock(value: string | null | undefined): string | null {
  return value && clockTime.test(value) ? value.slice(0, 5) : null;
}

export function firstDay({ start, end }: Schedule): string | null {
  return start?.day ?? end?.day ?? null;
}

export function lastDay({ start, end }: Schedule): string | null {
  return end?.day ?? start?.day ?? null;
}

export function hasDay(schedule: Schedule, day: string): boolean {
  const first = firstDay(schedule);
  return first !== null && first <= day && day <= lastDay(schedule)!;
}

/**
 * 先按日期。同一天里日程在前，全天的最前，再按开始钟点；待办在后，按到期钟点，没有钟点的最后（023 MODIFIED-2）。
 * onDay 是清单本身的那一天：之前就开始的日程排在这一天里，按全天算。只有日程有 start。
 */
export function sortKey(schedule: Schedule, onDay?: string): string {
  const { start, end, all_day } = schedule;
  const first = firstDay(schedule) ?? "9999-12-31";
  if (!start) return `${first} 1 ${clock(end?.time) ?? "99:99"}`;
  if (onDay && first < onDay) return `${onDay} 0`;
  return `${first} 0 ${(!all_day && clock(start.time)) || ""}`.trimEnd();
}

/** 「今天」「明天」「昨天」；再远写日期，往后的带上星期。 */
export function relativeDay(day: string, today: string): string {
  if (day === today) return "今天";
  if (day === addDays(today, 1)) return "明天";
  if (day === addDays(today, -1)) return "昨天";
  const date = formatShortDay(day);
  return day > today ? `${date} ${formatWeekday(day)}` : date;
}

/** 不带日期的时间：待办「15:00」，日程「15:00–16:00」「全天」；没有钟点为空字符串。 */
export function timeText({ start, end, all_day }: Schedule): string {
  if (all_day) return "全天";
  return [clock(start?.time), clock(end?.time)].filter(Boolean).join("–");
}

/** 「12月28日–30日」，跨月时两头都写月份。 */
function dayRange(first: string, last: string): string {
  const until = monthOf(first) === monthOf(last) ? `${Number(last.slice(8))}日` : formatShortDay(last);
  return `${formatShortDay(first)}–${until}`;
}

/** 日期加时间。hideDay 是清单本身的那一天（「今天」卡片、日历里选中的那天），再写一遍是多余的。 */
export function scheduleText(
  schedule: Schedule,
  today: string,
  { hideDay }: { hideDay?: string } = {},
): string {
  const first = firstDay(schedule);
  if (!first) return "";
  const last = lastDay(schedule)!;
  const { start, end, all_day } = schedule;
  if (first !== last) {
    if (all_day) return dayRange(first, last);
    const side = (day: string, time: string | null | undefined) =>
      [relativeDay(day, today), clock(time)].filter(Boolean).join(" ");
    return `${side(first, start?.time)} – ${side(last, end?.time)}`;
  }
  return [first === hideDay ? "" : relativeDay(first, today), timeText(schedule)].filter(Boolean).join(" ");
}
