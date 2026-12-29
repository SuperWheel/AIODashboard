import { addDays, formatShortDay, formatWeekday, weekdayIndex } from "../model/day";
import { everyText, isWorkdays, NO_REPEAT, repeatText, WORKDAYS, weekdaysText, type RepeatRule } from "../model/repeat";
import { diffDays } from "./dates";
import { setDueDay, setStartDay, type ScheduleDraft } from "./schedule";

export type RepeatPreset = "none" | "daily" | "workdays" | "weekly" | "monthly" | "yearly";
export type RepeatUnit = "daily" | "weekly" | "monthly" | "yearly";

const every = (unit: RepeatUnit, weekdays: readonly number[] = []): RepeatRule => ({ unit, interval: 1, weekdays });

export const PRESETS: { key: RepeatPreset; rule: RepeatRule }[] = [
  { key: "none", rule: NO_REPEAT },
  { key: "daily", rule: every("daily") },
  { key: "workdays", rule: every("weekly", WORKDAYS) },
  { key: "weekly", rule: every("weekly") },
  { key: "monthly", rule: every("monthly") },
  { key: "yearly", rule: every("yearly") },
];

export const UNITS: { key: RepeatUnit; name: string }[] = [
  { key: "daily", name: "天" },
  { key: "weekly", name: "周" },
  { key: "monthly", name: "月" },
  { key: "yearly", name: "年" },
];

export const MAX_INTERVAL = 99;

/** 各次从哪天推算：日程是开始日期，待办是到期日期。 */
export const repeatDay = (d: ScheduleDraft) => d.startDay ?? d.endDay;

/** null 是自定义的规则。 */
export function presetOf({ unit, interval, weekdays }: RepeatRule): RepeatPreset | null {
  if (interval > 1) return null;
  if (!weekdays.length) return unit;
  return isWorkdays(weekdays) ? "workdays" : null;
}

/** 预设的具体含义。 */
export function presetHint(preset: RepeatPreset, day: string | null): string {
  if (preset === "workdays") return weekdaysText(WORKDAYS);
  if (!day) return "";
  if (preset === "weekly") return formatWeekday(day);
  if (preset === "monthly") return `${Number(day.slice(8))} 日`;
  return preset === "yearly" ? formatShortDay(day) : "";
}

export const presetRule = (preset: RepeatPreset): RepeatRule => PRESETS.find((p) => p.key === preset)!.rule;

/** 展开自定义时的规则：「不重复」没有间隔可调，先定为每周。 */
export const customStart = (rule: RepeatRule): RepeatRule => (rule.unit === "none" ? every("weekly") : rule);

const weekdayOf = (day: string) => weekdayIndex(day) + 1;

/** 没选过周几时，就是第一天的那个周几。 */
export function pickedWeekdays(rule: RepeatRule, day: string): readonly number[] {
  return rule.weekdays.length ? rule.weekdays : [weekdayOf(day)];
}

/** 至少留一个。只剩第一天的周几时记成空，以后改日期会跟着变。 */
export function toggleWeekday(rule: RepeatRule, weekday: number, day: string): RepeatRule {
  const old = pickedWeekdays(rule, day);
  const next = old.includes(weekday) ? old.filter((d) => d !== weekday) : [...old, weekday].sort();
  if (!next.length) return rule;
  return { ...rule, weekdays: next.length === 1 && next[0] === weekdayOf(day) ? [] : next };
}

export function setUnit(rule: RepeatRule, unit: RepeatUnit): RepeatRule {
  return rule.unit === unit ? rule : { ...rule, unit, weekdays: [] };
}

export function stepInterval(rule: RepeatRule, by: 1 | -1): RepeatRule {
  return { ...rule, interval: Math.min(Math.max(rule.interval + by, 1), MAX_INTERVAL) };
}

/** 填的日期不是选中的周几时，保存时后端会移到之后最近的一个（022 ADDED-2）。 */
export function firstRepeatDay({ weekdays }: RepeatRule, day: string): string {
  if (!weekdays.length) return day;
  return addDays(day, Math.min(...weekdays.map((d) => (d - weekdayOf(day) + 7) % 7)));
}

const dayText = (day: string, today: string) =>
  `${day.slice(0, 4) === today.slice(0, 4) ? "" : `${Number(day.slice(0, 4))}年`}${formatShortDay(day)}`;

/** 面板上填的日期不是第一次时，写明第一次是哪天。 */
export function movedText(rule: RepeatRule, day: string | null, today: string): string | null {
  if (!day) return null;
  const first = firstRepeatDay(rule, day);
  return first === day ? null : `第一次是 ${dayText(first, today)} ${formatWeekday(first)}`;
}

/** 写明第一次是哪天的一句说明。 */
export function repeatSentence(rule: RepeatRule, day: string, today: string): string {
  const on = {
    none: "",
    daily: "",
    weekly: `的${weekdaysText(pickedWeekdays(rule, day))}`,
    monthly: `的 ${Number(day.slice(8))} 日`,
    yearly: `的 ${formatShortDay(day)}`,
  }[rule.unit];
  return `${everyText(rule)}${on}重复，第一次是 ${dayText(firstRepeatDay(rule, day), today)}`;
}

/** 抽屉最下面的一句说明。每周、每月、每年跟着日期走，其余写明第一次是哪天。 */
export function repeatNote(rule: RepeatRule, d: ScheduleDraft, today: string): string {
  if (rule.unit === "none") return "只有这一次，不重复";
  const day = repeatDay(d);
  const preset = presetOf(rule);
  if (preset !== "weekly" && preset !== "monthly" && preset !== "yearly") return repeatSentence(rule, day ?? today, today);
  const hint = presetHint(preset, day ?? today);
  const text = preset === "weekly" ? `每${hint}` : `${everyText(rule)} ${hint}`;
  const which = d.kind === "event" ? "开始日期" : "到期日期";
  return `${text}重复，${day ? `跟着${which}走` : `${which}会填成今天`}`;
}

/** 各次都从日期推算，没有日期时补成今天。 */
export function pickRepeat(d: ScheduleDraft, rule: RepeatRule, today: string): ScheduleDraft {
  if (rule.unit === "none" || repeatDay(d)) return d;
  return d.kind === "event" ? setStartDay(d, today) : setDueDay(d, today);
}

/** 日期都清掉之后没法重复。 */
export function repeatAfter(d: ScheduleDraft, rule: RepeatRule): RepeatRule {
  return repeatDay(d) ? rule : NO_REPEAT;
}

/** 一次最多几天，与后端 repeat.rs 的限制一致：短于最短的间隔，同一天才不会有两次。 */
function maxDays({ unit, interval, weekdays }: RepeatRule, day: string): number {
  switch (unit) {
    case "none":
      return Infinity;
    case "daily":
      return interval;
    case "monthly":
      return 28 * interval;
    case "yearly":
      return 365 * interval;
    case "weekly": {
      const days = weekdays.length ? weekdays : [weekdayOf(day)];
      return Math.min(...days.map((d, i) => (i + 1 < days.length ? days[i + 1] - d : days[0] + 7 * interval - d)));
    }
  }
}

export function repeatProblem(d: ScheduleDraft, rule: RepeatRule): string | null {
  if (!d.startDay || !d.endDay) return null;
  const most = maxDays(rule, d.startDay);
  if (diffDays(d.startDay, d.endDay) < most) return null;
  return `${repeatText(rule)}重复的安排${most === 1 ? "不能跨到第二天" : `最长 ${most} 天`}`;
}
