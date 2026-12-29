import type { TodoRepeat } from "../api/types";
import { addDays } from "../model/day";
import { clampedDay, dayParts, diffDays, minutesOf, shiftMonth } from "./dates";
import type { DayFormValue, DayKind, DayRemind } from "./types";

export const DAY_COLORS: { name: string; value: string }[] = [
  { name: "暖金", value: "#C08424" },
  { name: "玫红", value: "#C4588F" },
  { name: "藤紫", value: "#6A4FBE" },
  { name: "湖蓝", value: "#4C97D8" },
  { name: "青玉", value: "#087F5B" },
  { name: "石墨", value: "#5F6875" },
];

export const DAY_KIND_TEXT: Record<DayKind, string> = {
  birthday: "生日",
  anniversary: "纪念日",
  countdown: "倒数日",
};

/** 013 只存这两种。 */
export const DAY_REPEATS: TodoRepeat[] = ["none", "yearly"];
export const DAY_REMIND_CHOICES = [0, 1, 3, 7];

const DEFAULT_REMIND: Record<DayKind, number[]> = {
  birthday: [1, 0],
  anniversary: [0],
  countdown: [3, 0],
};

export function defaultDayValue(kind: DayKind, date: string): DayFormValue {
  return {
    kind,
    title: "",
    color: DAY_COLORS[0].value,
    date,
    repeat: kind === "countdown" ? "none" : "yearly",
    remind: { days_before: DEFAULT_REMIND[kind], time: "09:00" },
    notes: "",
  };
}

/** 今天起（含今天）的下一次。2 月 29 日在平年落到 2 月 28 日，31 日在小月落到月底。 */
export function nextOccurrence(date: string, repeat: TodoRepeat, today: string): string {
  if (repeat === "none" || date >= today) return date;
  if (repeat === "daily") return today;
  if (repeat === "weekly") {
    const past = diffDays(date, today) % 7;
    return past === 0 ? today : addDays(today, 7 - past);
  }
  const { month, date: d } = dayParts(date);
  const now = dayParts(today);
  if (repeat === "yearly") {
    const thisYear = clampedDay(now.year, month, d);
    return thisYear >= today ? thisYear : clampedDay(now.year + 1, month, d);
  }
  const thisMonth = clampedDay(now.year, now.month, d);
  if (thisMonth >= today) return thisMonth;
  const [year, m] = shiftMonth(today.slice(0, 7), 1).split("-").map(Number);
  return clampedDay(year, m, d);
}

/**
 * 日期旁边那行字。纪念日看已经过了多久，生日和倒数日看离下一次还有多久。
 * n 为 null 时只写 before（「就是今天」）。
 */
export function dayDistance(
  value: Pick<DayFormValue, "kind" | "date" | "repeat">,
  today: string,
): { before: string; n: number | null } {
  const passed = diffDays(value.date, today);
  if (passed === 0) return { before: "就是今天", n: null };
  if (value.kind === "anniversary" && passed > 0) return { before: "已经", n: passed };
  const left = diffDays(today, nextOccurrence(value.date, value.repeat, today));
  if (left === 0) return { before: "就是今天", n: null };
  return left > 0 ? { before: "还有", n: left } : { before: "已过", n: -left };
}

/** 「提前 3 天、当天 10:00」 */
export function dayRemindText(remind: DayRemind | null): string {
  if (!remind || remind.days_before.length === 0) return "不提醒";
  const days = [...remind.days_before]
    .sort((a, b) => b - a)
    .map((n) => (n === 0 ? "当天" : `提前 ${n} 天`));
  const minutes = minutesOf(remind.time);
  return `${days.join("、")} ${Math.floor(minutes / 60)}:${remind.time.slice(3)}`;
}

/** 点一下加上，再点去掉；全去掉就是不提醒。 */
export function toggleRemindDay(remind: DayRemind | null, n: number): DayRemind | null {
  const days = remind?.days_before ?? [];
  const next = days.includes(n) ? days.filter((d) => d !== n) : [...days, n].sort((a, b) => b - a);
  return next.length ? { days_before: next, time: remind?.time ?? "09:00" } : null;
}
