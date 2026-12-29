import type { TodoKind } from "../api/types";
import { addDays, formatShortDay, weekdayIndex } from "../model/day";
import { addMinutes, diffDays, minutesOf, nextHour, timeOf } from "./dates";
import type { Schedule } from "./types";

/**
 * 表单里正在填的时间（023 ADDED-2、ADDED-5）。待办只用 endDay、endTime，就是到期；日程两头都用。
 * 它允许暂时缺一半，保存时由 toSchedule 收成后端允许的写法。打开「全天」时钟点留在这里不丢，关掉就回来。
 */
export interface ScheduleDraft {
  kind: TodoKind;
  startDay: string | null;
  startTime: string | null;
  endDay: string | null;
  endTime: string | null;
  allDay: boolean;
}

export interface ScheduleContext {
  today: string;
  /** 子任务可以只有时间没有日期（日期跟随父任务），所以不自动补「今天」 */
  child?: boolean;
}

export const EMPTY_SCHEDULE: Schedule = { start: null, end: null, all_day: false };

/** 开始和结束都有日期的是日程。 */
export const kindOf = ({ start, end }: Schedule): TodoKind => (start?.day && end?.day ? "event" : "todo");

export function draftOf(schedule: Schedule, kind: TodoKind = kindOf(schedule)): ScheduleDraft {
  const { start, end } = schedule;
  if (kind === "todo") {
    // 旧写法里只填了开始的，就是到期
    const due = end ?? start;
    return { kind, startDay: null, startTime: null, endDay: due?.day ?? null, endTime: due?.time ?? null, allDay: false };
  }
  return {
    kind,
    startDay: start?.day ?? null,
    startTime: start?.time ?? null,
    endDay: end?.day ?? null,
    endTime: end?.time ?? null,
    allDay: schedule.all_day,
  };
}

/** 从日历进来：选中的那天，下一个整点开始，一小时。 */
export function presetSchedule(day: string, nowTime: string): Schedule {
  const time = nextHour(nowTime);
  return { start: { day, time }, end: addMinutes(day, time, 60), all_day: false };
}

/** 换类型时的时间（023 ADDED-11）。待办没有到期日期时换不了，返回 null。 */
export function convertSchedule({ start, end, all_day }: Schedule, to: TodoKind): Schedule | null {
  if (to === "todo") {
    return { start: null, end: end && { day: end.day, time: all_day ? null : end.time }, all_day: false };
  }
  const due = end ?? start;
  if (!due?.day) return null;
  const { day, time } = due;
  return time
    ? { start: { day, time }, end: addMinutes(day, time, 60), all_day: false }
    : { start: { day, time: null }, end: { day, time: null }, all_day: true };
}

/** 面板里切换「待办｜日程」。没有到期时间的待办，预填今天下一个整点起一小时。 */
export function switchKind(d: ScheduleDraft, to: TodoKind, today: string, nowTime: string): ScheduleDraft {
  if (d.kind === to) return d;
  return draftOf(convertSchedule(toSchedule(d), to) ?? presetSchedule(today, nowTime), to);
}

export function setDueDay(d: ScheduleDraft, day: string): ScheduleDraft {
  return { ...d, endDay: day };
}

/** 只选了钟点时日期补成今天。 */
export function setDueTime(d: ScheduleDraft, time: string, ctx: ScheduleContext): ScheduleDraft {
  return { ...d, endTime: time, endDay: d.endDay ?? (ctx.child ? null : ctx.today) };
}

export function clearDue(d: ScheduleDraft): ScheduleDraft {
  return { ...d, endDay: null, endTime: null };
}

export const hasStart = (d: ScheduleDraft) => Boolean(d.startDay || d.startTime);
export const hasEnd = (d: ScheduleDraft) => Boolean(d.endDay || d.endTime);

/** 两头都有、只有一头有时间时，把另一头的时间补上（同一天差一小时，不同天取同一钟点）。 */
function complete(d: ScheduleDraft): ScheduleDraft {
  if (d.allDay || !hasStart(d) || !hasEnd(d)) return d;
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
  return { ...d, allDay: true, startDay: d.startDay ?? d.endDay ?? ctx.today };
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

/** 清空开始。只剩结束时不能是全天，所以全天一并关掉。 */
export function clearStart(d: ScheduleDraft): ScheduleDraft {
  return {
    ...d,
    startDay: null,
    startTime: null,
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

/**
 * 面板还是「开始」「结束」两行时用：按填了几头定类型，两头都有日期的是日程。
 * 其余是待办，到期取结束，没有结束取开始。canBeEvent：子任务和有子任务的只能是待办。
 */
export function settle(d: ScheduleDraft, canBeEvent: boolean): ScheduleDraft {
  if (canBeEvent && d.startDay && d.endDay) return { ...d, kind: "event" };
  const [endDay, endTime] = hasEnd(d) ? [d.endDay, d.endTime] : [d.startDay, d.startTime];
  return { kind: "todo", startDay: null, startTime: null, endDay, endTime: d.allDay ? null : endTime, allDay: false };
}

function span(startDay: string, startTime: string, endDay: string, endTime: string): number {
  return diffDays(startDay, endDay) * 1440 + minutesOf(endTime) - minutesOf(startTime);
}

/** 不能保存的原因；没有问题时为 null。 */
export function scheduleProblem(d: ScheduleDraft): string | null {
  if (!hasStart(d) || !hasEnd(d)) return null;
  if (d.allDay || !d.startTime || !d.endTime) {
    return d.startDay && d.endDay && d.endDay < d.startDay ? "结束日期不能早于开始日期" : null;
  }
  const length =
    d.startDay && d.endDay
      ? span(d.startDay, d.startTime, d.endDay, d.endTime)
      : minutesOf(d.endTime) - minutesOf(d.startTime);
  return length > 0 ? null : "结束要晚于开始";
}

/** 收成后端允许的写法。日程两头都只有日期时按全天存；只有一头时把那一头交出去，由后端补上或说明缺什么。 */
export function toSchedule(d: ScheduleDraft): Schedule {
  const end = hasEnd(d) ? { day: d.endDay, time: d.endTime } : null;
  if (d.kind === "todo") return { start: null, end, all_day: false };
  const start = hasStart(d) ? { day: d.startDay, time: d.startTime } : null;
  const allDay = Boolean(start?.day) && (d.allDay || (!d.startTime && !d.endTime));
  if (!allDay) return { start, end, all_day: false };
  return { start: { day: d.startDay, time: null }, end: end && { day: d.endDay, time: null }, all_day: true };
}

/** 有日期就能提醒，没有钟点的从当天 09:00 往前算（023 ADDED-9）。 */
export function canRemind({ start, end }: Schedule): boolean {
  return Boolean(start?.day ?? end?.day);
}

/** 日期胶囊：今天写「今天 12月26日」，别的写「12月27日 周日」，不是今年的写年份。 */
export function dayPillText(day: string, today: string): string {
  if (day === today) return `今天 ${formatShortDay(day)}`;
  if (day.slice(0, 4) !== today.slice(0, 4)) return day.replaceAll("-", "/");
  return `${formatShortDay(day)} 周${"一二三四五六日"[weekdayIndex(day)]}`;
}

/** 面板里的单选提醒用；多选的写法见 remind.ts。 */
export const REMIND_CHOICES: (number | null)[] = [null, 0, 5, 15, 60, 1440];

/** 有起止时间的写「开始时」，只有一头的写「到点时」。 */
export function remindText(minutes: number | null, schedule: Schedule): string {
  if (minutes === null) return "不提醒";
  if (minutes === 0) return schedule.start && schedule.end ? "开始时" : "到点时";
  if (minutes % 1440 === 0) return `提前 ${minutes / 1440} 天`;
  if (minutes % 60 === 0) return `提前 ${minutes / 60} 小时`;
  return `提前 ${minutes} 分钟`;
}
