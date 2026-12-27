import type { DayPeriod, Schedule, TodoView } from "../api/types";
import { addDays, formatShortDay, formatWeekday } from "./day";

export const NO_SCHEDULE: Schedule = { start: null, end: null, all_day: false };

const PERIODS: Record<DayPeriod, { text: string; end: string }> = {
  morning: { text: "上午", end: "12:00" },
  afternoon: { text: "下午", end: "18:00" },
  evening: { text: "晚上", end: "24:00" },
};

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

/** 列表显示用的时间安排。协议 8 还没有 effective，按 012 的对照表换算。 */
export function effectiveSchedule(view: TodoView): Schedule {
  if (view.effective) return view.effective;
  const day = view.planned_day ?? null;
  const { time } = view;
  if (time?.kind === "before") {
    return { start: null, end: { day, time: time.value }, all_day: false };
  }
  return {
    start: {
      day,
      time: time?.kind === "at" ? time.value : null,
      period: time?.kind === "period" ? time.value : null,
    },
    end: null,
    all_day: false,
  };
}

/** 同一天里的先后：开始时刻，只有结束取结束，时段取其结束；同一时刻先开始的、后截止的；没有时间的排最后。 */
export function sortKey(schedule: Schedule): string {
  const { start, end } = schedule;
  const day = firstDay(schedule) ?? "9999-12-31";
  const time =
    clock(start?.time) ??
    (start?.period ? PERIODS[start.period]?.end : null) ??
    (start ? null : clock(end?.time)) ??
    "99:99";
  return `${day} ${time}${start ? "" : " 前"}`;
}

/** 「今天」「明天」「昨天」；再远写日期，往后的带上星期。 */
export function relativeDay(day: string, today: string): string {
  if (day === today) return "今天";
  if (day === addDays(today, 1)) return "明天";
  if (day === addDays(today, -1)) return "昨天";
  const date = formatShortDay(day);
  return day > today ? `${date} ${formatWeekday(day)}` : date;
}

/** 不带日期的时间：「20:00」「晚上」「15:00 前」「15:00–16:00」「全天」；没有时间为空字符串。 */
export function timeText({ start, end, all_day }: Schedule): string {
  if (all_day) return "全天";
  const from = clock(start?.time);
  const to = clock(end?.time);
  if (from && to) return `${from}–${to}`;
  if (from) return from;
  if (start?.period) return PERIODS[start.period]?.text ?? "";
  return to ? `${to} 前` : "";
}

/**
 * 日期加时间。hideDay 是清单本身的那一天（「今天」卡片、日历里选中的那天），再写一遍是多余的。
 * 只有截止日期、没有时间的，写成「明天前」会有歧义，写「明天截止」。
 */
export function scheduleText(
  schedule: Schedule,
  today: string,
  { hideDay }: { hideDay?: string } = {},
): string {
  const first = firstDay(schedule);
  if (!first) return "";
  const last = lastDay(schedule)!;
  const { start, end } = schedule;
  if (first !== last) {
    const side = (day: string, time: string | null | undefined) =>
      [relativeDay(day, today), clock(time)].filter(Boolean).join(" ");
    return `${side(first, start?.time)} – ${side(last, end?.time)}`;
  }
  const time = timeText(schedule);
  const day = first === hideDay ? "" : relativeDay(first, today);
  if (!start && !time) return `${day || (first === today ? "今天" : "当天")}截止`;
  return [day, time].filter(Boolean).join(" ");
}
