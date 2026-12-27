import { addDays, formatShortDay, weekdayIndex } from "../model/day";
import { addMinutes, diffDays, minutesOf, nextHour, timeOf } from "./dates";
import type { DayPeriod, RepeatRule, Schedule } from "./types";

/**
 * 表单里正在填的时间。它允许暂时缺一半，保存时由 toSchedule 收成 012 允许的写法。
 * 打开「全天」时时间留在这里不丢，关掉就回来。
 */
export interface ScheduleDraft {
  startDay: string | null;
  startTime: string | null;
  startPeriod: DayPeriod | null;
  endDay: string | null;
  endTime: string | null;
  allDay: boolean;
}

export interface ScheduleContext {
  today: string;
  /** 子任务可以只有时间没有日期（日期跟随父任务），所以不自动补「今天」 */
  child?: boolean;
}

export const PERIODS: { value: DayPeriod; label: string }[] = [
  { value: "morning", label: "上午" },
  { value: "afternoon", label: "下午" },
  { value: "evening", label: "晚上" },
];

/** 选了大概时段再打开滚轮时，滚轮停在哪 */
export const PERIOD_ANCHOR: Record<DayPeriod, string> = {
  morning: "09:00",
  afternoon: "14:00",
  evening: "20:00",
};

export const EMPTY_SCHEDULE: Schedule = { start: null, end: null, all_day: false };

export function draftOf(schedule: Schedule): ScheduleDraft {
  return {
    startDay: schedule.start?.day ?? null,
    startTime: schedule.start?.time ?? null,
    startPeriod: schedule.start?.period ?? null,
    endDay: schedule.end?.day ?? null,
    endTime: schedule.end?.time ?? null,
    allDay: schedule.all_day,
  };
}

/** 从日历进来：选中的那天，下一个整点开始，一小时。 */
export function presetSchedule(day: string, nowTime: string): Schedule {
  const time = nextHour(nowTime);
  return {
    start: { day, time, period: null },
    end: addMinutes(day, time, 60),
    all_day: false,
  };
}

export const hasStart = (d: ScheduleDraft) => Boolean(d.startDay || d.startTime || d.startPeriod);
export const hasEnd = (d: ScheduleDraft) => Boolean(d.endDay || d.endTime);

/** 两头都有、只有一头有时间时，把另一头的时间补上（同一天差一小时，不同天取同一钟点）。 */
function complete(d: ScheduleDraft): ScheduleDraft {
  if (d.allDay || d.startPeriod || !hasStart(d) || !hasEnd(d)) return d;
  const next = { ...d };
  // 子任务：两头要么都有日期，要么都没有
  next.startDay ??= next.endDay;
  next.endDay ??= next.startDay;
  if (next.startTime && !next.endTime && next.endDay) {
    if (next.startDay === next.endDay) {
      const end = addMinutes(next.endDay, next.startTime, 60);
      next.endDay = end.day;
      next.endTime = end.time;
    } else next.endTime = next.startTime;
  } else if (next.endTime && !next.startTime && next.startDay) {
    next.startTime =
      next.startDay === next.endDay
        ? timeOf(Math.max(minutesOf(next.endTime) - 60, 0))
        : next.endTime;
  }
  return next;
}

export function setAllDay(d: ScheduleDraft, on: boolean, ctx: ScheduleContext): ScheduleDraft {
  if (!on) return complete({ ...d, allDay: false });
  return {
    ...d,
    allDay: true,
    startPeriod: null,
    startDay: d.startDay ?? d.endDay ?? ctx.today,
  };
}

/** 改开始日期时，结束日期跟着移动同样的天数。 */
export function setStartDay(d: ScheduleDraft, day: string): ScheduleDraft {
  const endDay = d.startDay && d.endDay ? addDays(d.endDay, diffDays(d.startDay, day)) : d.endDay;
  return complete({ ...d, startDay: day, endDay });
}

/** 改开始时间时保持原来的时长。 */
export function setStartTime(d: ScheduleDraft, time: string, ctx: ScheduleContext): ScheduleDraft {
  const next: ScheduleDraft = {
    ...d,
    startTime: time,
    startPeriod: null,
    startDay: d.startDay ?? d.endDay ?? (ctx.child ? null : ctx.today),
  };
  if (d.startTime && d.endTime) {
    if (d.startDay && d.endDay) {
      const length = span(d.startDay, d.startTime, d.endDay, d.endTime);
      if (length > 0) {
        const end = addMinutes(d.startDay, time, length);
        next.endDay = end.day;
        next.endTime = end.time;
      }
    } else {
      // 没有日期就没法跨到第二天，放不下时停在 23:59
      const length = minutesOf(d.endTime) - minutesOf(d.startTime);
      if (length > 0) next.endTime = timeOf(Math.min(minutesOf(time) + length, 1439));
    }
  }
  return complete(next);
}

/** 只定个大概：不再有具体时间，也不能有结束。 */
export function setStartPeriod(
  d: ScheduleDraft,
  period: DayPeriod,
  ctx: ScheduleContext,
): ScheduleDraft {
  return {
    startDay: d.startDay ?? d.endDay ?? (ctx.child ? null : ctx.today),
    startTime: null,
    startPeriod: period,
    endDay: null,
    endTime: null,
    allDay: false,
  };
}

/** 清空开始。只剩结束时不能是全天，所以全天一并关掉。 */
export function clearStart(d: ScheduleDraft): ScheduleDraft {
  return {
    ...d,
    startDay: null,
    startTime: null,
    startPeriod: null,
    endTime: d.allDay ? null : d.endTime,
    allDay: false,
  };
}

export function setEndDay(d: ScheduleDraft, day: string): ScheduleDraft {
  return complete({ ...d, endDay: day });
}

export function setEndTime(d: ScheduleDraft, time: string, ctx: ScheduleContext): ScheduleDraft {
  return complete({
    ...d,
    endTime: time,
    endDay: d.endDay ?? d.startDay ?? (ctx.child ? null : ctx.today),
  });
}

export function clearEnd(d: ScheduleDraft): ScheduleDraft {
  return { ...d, endDay: null, endTime: null };
}

function span(startDay: string, startTime: string, endDay: string, endTime: string): number {
  return diffDays(startDay, endDay) * 1440 + minutesOf(endTime) - minutesOf(startTime);
}

/** 不能保存的原因；没有问题时为 null。 */
export function scheduleProblem(d: ScheduleDraft): string | null {
  if (!hasStart(d) || !hasEnd(d) || d.startPeriod) return null;
  if (d.allDay || !d.startTime || !d.endTime) {
    return d.startDay && d.endDay && d.endDay < d.startDay ? "结束日期不能早于开始日期" : null;
  }
  const length =
    d.startDay && d.endDay
      ? span(d.startDay, d.startTime, d.endDay, d.endTime)
      : minutesOf(d.endTime) - minutesOf(d.startTime);
  return length > 0 ? null : "结束要晚于开始";
}

/** 收成 012 ADDED-1 允许的写法。两头都只有日期时按全天存。 */
export function toSchedule(d: ScheduleDraft): Schedule {
  const start = hasStart(d);
  const end = hasEnd(d) && !d.startPeriod;
  const datesOnly = start && end && !d.startTime && !d.endTime;
  const allDay = start && Boolean(d.startDay) && (d.allDay || datesOnly);
  return {
    start: start
      ? { day: d.startDay, time: allDay ? null : d.startTime, period: allDay ? null : d.startPeriod }
      : null,
    end: end ? { day: d.endDay, time: allDay ? null : d.endTime } : null,
    all_day: allDay,
  };
}

/** 有没有具体时刻可以提醒（012 ADDED-5：开始时刻，只填结束时取结束时刻）。 */
export function canRemind(schedule: Schedule): boolean {
  return Boolean(schedule.start ? schedule.start.time : schedule.end?.time);
}

/** 日期胶囊：今天写「今天 12月26日」，别的写「12月27日 周日」，不是今年的写年份。 */
export function dayPillText(day: string, today: string): string {
  if (day === today) return `今天 ${formatShortDay(day)}`;
  if (day.slice(0, 4) !== today.slice(0, 4)) return day.replaceAll("-", "/");
  return `${formatShortDay(day)} 周${"一二三四五六日"[weekdayIndex(day)]}`;
}

export function periodText(period: DayPeriod): string {
  return PERIODS.find((p) => p.value === period)!.label;
}

function dayWord(day: string, today: string): string {
  const n = diffDays(today, day);
  if (n === 0) return "今天";
  if (n === 1) return "明天";
  if (n === -1) return "昨天";
  return day.slice(0, 4) === today.slice(0, 4) ? formatShortDay(day) : day.replaceAll("-", "/");
}

/**
 * 列表里的时间字样：「20:00」「明天 15:00 前」「15:00–16:00」「晚上」。
 * 今天的不写日期；没有日期时返回空字符串。
 */
export function scheduleText(schedule: Schedule, today: string): string {
  const { start, end, all_day } = schedule;
  const prefix = (day: string | null) => (day && day !== today ? `${dayWord(day, today)} ` : "");
  if (start && end) {
    if (all_day || !start.time || !end.time) {
      if (!start.day || !end.day) return "";
      if (start.day === end.day) return start.day === today ? "全天" : dayWord(start.day, today);
      return `${dayWord(start.day, today)}–${dayWord(end.day, today)}`;
    }
    if (start.day === end.day) return `${prefix(start.day)}${start.time}–${end.time}`;
    return `${dayWord(start.day!, today)} ${start.time}–${dayWord(end.day!, today)} ${end.time}`;
  }
  if (start) {
    const at = start.time ?? (start.period && periodText(start.period));
    if (at) return `${prefix(start.day)}${at}`;
    if (!start.day) return "";
    return all_day && start.day === today ? "全天" : dayWord(start.day, today);
  }
  if (end) {
    if (end.time) return `${prefix(end.day)}${end.time} 前`;
    return end.day ? `${dayWord(end.day, today)}截止` : "";
  }
  return "";
}

export const REPEATS: { value: RepeatRule; label: string }[] = [
  { value: "none", label: "不重复" },
  { value: "daily", label: "每天" },
  { value: "weekly", label: "每周" },
  { value: "monthly", label: "每月" },
  { value: "yearly", label: "每年" },
];

export function repeatText(rule: RepeatRule): string {
  return REPEATS.find((r) => r.value === rule)!.label;
}

export const REMIND_CHOICES: (number | null)[] = [null, 0, 5, 15, 60, 1440];

/** 有起止时间的写「开始时」，只有一头的写「到点时」。 */
export function remindText(minutes: number | null, schedule: Schedule): string {
  if (minutes === null) return "不提醒";
  if (minutes === 0) return schedule.start && schedule.end ? "开始时" : "到点时";
  if (minutes % 1440 === 0) return `提前 ${minutes / 1440} 天`;
  if (minutes % 60 === 0) return `提前 ${minutes / 60} 小时`;
  return `提前 ${minutes} 分钟`;
}
