import type { Todo, TodoRepeat } from "../api/types";

export const REPEAT_TEXT: Record<TodoRepeat, string> = {
  none: "不重复",
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
  yearly: "每年",
};

/** 重复规则（022）。weekdays：1 = 周一 … 7 = 周日，空的表示跟着开始日期的周几。 */
export interface RepeatRule {
  unit: TodoRepeat;
  interval: number;
  weekdays: readonly number[];
}

export const NO_REPEAT: RepeatRule = { unit: "none", interval: 1, weekdays: [] };
export const WORKDAYS: readonly number[] = [1, 2, 3, 4, 5];

export function repeatOf(todo: Pick<Todo, "repeat" | "repeat_interval" | "repeat_weekdays">): RepeatRule {
  return { unit: todo.repeat ?? "none", interval: todo.repeat_interval ?? 1, weekdays: todo.repeat_weekdays ?? [] };
}

export function sameRepeat(a: RepeatRule, b: RepeatRule): boolean {
  return a.unit === b.unit && a.interval === b.interval && String(a.weekdays) === String(b.weekdays);
}

export const isWorkdays = (days: readonly number[]) => String(days) === String(WORKDAYS);

/** 「周三、周日」；正好周一到周五时写「周一至周五」。 */
export function weekdaysText(days: readonly number[]): string {
  return isWorkdays(days) ? "周一至周五" : days.map((d) => `周${"一二三四五六日"[d - 1]}`).join("、");
}

const UNITS: Record<TodoRepeat, string> = { none: "", daily: "天", weekly: "周", monthly: "个月", yearly: "年" };

/** 「每周」「每 2 个月」，不带周几。 */
export function everyText({ unit, interval }: RepeatRule): string {
  return interval === 1 ? REPEAT_TEXT[unit] : `每 ${interval} ${UNITS[unit]}`;
}

/** 与后端 repeat.rs 的写法一致（022 ADDED-5）。 */
export function repeatText(rule: RepeatRule): string {
  if (!rule.weekdays.length) return everyText(rule);
  if (rule.interval === 1 && isWorkdays(rule.weekdays)) return "工作日";
  return `${everyText(rule)} · ${weekdaysText(rule.weekdays)}`;
}

/** 时间后面写上「· 每周」；没有时间就只写「每周」。 */
export function withRepeat(text: string, repeat?: RepeatRule): string {
  return [text, repeat && repeatText(repeat)].filter(Boolean).join(" · ");
}

/**
 * 界面认一张卡片用的标识。重复待办的几次编号相同，要带上是哪一次；不重复的就是编号本身。
 * 只有调后端时才拆开。
 */
export function taskKey(id: string, occurrence?: { day: string } | null): string {
  return occurrence ? `${id}@${occurrence.day}` : id;
}

export function todoRef(key: string): { id: string; occurrence?: string } {
  const [id, occurrence] = key.split("@");
  return occurrence ? { id, occurrence } : { id };
}

/** 删除作用于整条：同一条的几次只留一个编号。 */
export function todoIds(keys: Iterable<string>): string[] {
  return [...new Set([...keys].map((key) => todoRef(key).id))];
}
