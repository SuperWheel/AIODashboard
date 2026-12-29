import type { Schedule } from "../api/types";
import { formatShortDay } from "../model/day";
import { addMinutes } from "./dates";

/** 提醒存的是提前的分钟数，0 = 准时。列表总是升序、不重复（023 ADDED-8、ADDED-15）。 */
export const REMIND_PRESETS: readonly number[] = [0, 5, 15, 30, 60, 120, 1440, 10080];
export const MAX_REMINDERS = 5;
/** 366 天，和后端的上限一致 */
export const MAX_REMIND_MINUTES = 527040;
/** 没有钟点的，从当天这个时刻往前算 */
const WHOLE_DAY_TIME = "09:00";

export type RemindUnit = "minute" | "hour" | "day" | "week";
export const REMIND_UNITS: { key: RemindUnit; name: string; minutes: number }[] = [
  { key: "minute", name: "分钟", minutes: 1 },
  { key: "hour", name: "小时", minutes: 60 },
  { key: "day", name: "天", minutes: 1440 },
  { key: "week", name: "周", minutes: 10080 },
];

/** 胶囊上的字：「准时」「15 分钟」「1 天」，用能整除的最大单位。 */
export function leadText(minutes: number): string {
  if (minutes === 0) return "准时";
  const unit = [...REMIND_UNITS].reverse().find((u) => minutes % u.minutes === 0)!;
  return `${minutes / unit.minutes} ${unit.name}`;
}

/** 面板里「提醒」一行的值。 */
export function remindValue(reminders: readonly number[]): string {
  if (reminders.length === 0) return "不提醒";
  if (reminders.length > 2) return `${reminders.length} 个提醒`;
  const early = reminders.filter((m) => m > 0);
  return [
    ...(reminders.includes(0) ? ["准时"] : []),
    ...(early.length ? [`提前 ${early.map(leadText).join("、")}`] : []),
  ].join("、");
}

/** 自定义的一个换算成分钟；数字不是 1–99，或超过 366 天时为 null。 */
export function customMinutes(count: number, unit: RemindUnit): number | null {
  if (!Number.isInteger(count) || count < 1 || count > 99) return null;
  const minutes = count * REMIND_UNITS.find((u) => u.key === unit)!.minutes;
  return minutes <= MAX_REMIND_MINUTES ? minutes : null;
}

/** 不在预设里的，排在预设后面，各带一个叉。 */
export const customReminders = (reminders: readonly number[]) => reminders.filter((m) => !REMIND_PRESETS.includes(m));

/** 加号能不能点。已经选了的可以点，只是不会再多一个。 */
export function canAddReminder(reminders: readonly number[], minutes: number | null): boolean {
  return minutes !== null && minutes <= MAX_REMIND_MINUTES && reminders.length < MAX_REMINDERS;
}

/** 加不了，或已经有了时，原样返回。 */
export function addReminder(reminders: number[], minutes: number): number[] {
  if (reminders.includes(minutes) || !canAddReminder(reminders, minutes)) return reminders;
  return [...reminders, minutes].sort((a, b) => a - b);
}

export function toggleReminder(reminders: number[], minutes: number): number[] {
  return reminders.includes(minutes) ? reminders.filter((m) => m !== minutes) : addReminder(reminders, minutes);
}

/** 从哪个时刻往前算：日程是开始，待办是到期。没有日期时为 null。 */
function baseOf({ start, end }: Schedule): { day: string; time: string } | null {
  const side = start ?? end;
  return side?.day ? { day: side.day, time: side.time ?? WHOLE_DAY_TIME } : null;
}

const momentAt = (base: { day: string; time: string }, minutes: number) => addMinutes(base.day, base.time.slice(0, 5), -minutes);

/** 每个提醒的时刻，与后端的 remind_times 写法相同、一一对应。收实际生效的时间。 */
export function remindMoments(schedule: Schedule, reminders: readonly number[]): string[] {
  const base = baseOf(schedule);
  return base ? reminders.map((m) => momentAt(base, m)).map(({ day, time }) => `${day}T${time}`) : [];
}

/** 「12月28日 12:00」；没有日期或加不了时为空字符串。 */
export function momentText(schedule: Schedule, minutes: number | null): string {
  const base = baseOf(schedule);
  if (!base || minutes === null) return "";
  const { day, time } = momentAt(base, minutes);
  return `${formatShortDay(day)} ${time}`;
}

/** 卡片下面的一句：按先后写出时刻，同一天的日期只写一次。 */
export function remindNote(schedule: Schedule, reminders: readonly number[]): string {
  if (reminders.length === 0) return "不提醒";
  const moments = remindMoments(schedule, reminders).sort();
  if (moments.length === 0) return "先填到期时间";
  const texts = moments.map((moment, i) => {
    const [day, time] = moment.split("T");
    return moments[i - 1]?.startsWith(day) ? time : `${formatShortDay(day)} ${time}`;
  });
  return `${texts.join("、")} 提醒`;
}
