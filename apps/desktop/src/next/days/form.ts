import type { DayFormValue } from "../sheet/types";
import type { DayInput, SpecialDay } from "./types";

/** 面板里几个提前天数共用一个钟点，后端每个提醒各有钟点：打开时取第一个的。 */
export function toDayForm(day: SpecialDay): DayFormValue {
  return {
    kind: day.kind,
    title: day.name,
    color: day.color,
    date: day.date,
    repeat: day.repeat,
    remind: day.reminders.length > 0
      ? {
          days_before: [...new Set(day.reminders.map((r) => r.days_before))].sort((a, b) => b - a),
          time: day.reminders[0].time,
        }
      : null,
    notes: day.note ?? "",
  };
}

export function toDayInput(value: DayFormValue): DayInput {
  return {
    kind: value.kind,
    name: value.title,
    color: value.color,
    date: value.date,
    // 后端只有每年重复和不重复，面板也只给这两种
    repeat: value.repeat === "yearly" ? "yearly" : "none",
    note: value.notes || null,
    reminders: value.remind
      ? value.remind.days_before.map((days_before) => ({ days_before, time: value.remind!.time }))
      : [],
  };
}

/** 只带改过的字段。提醒没动就不写，免得把各自不同的钟点抹平。 */
export function dayChanges(before: SpecialDay, value: DayFormValue): Partial<DayInput> {
  const was = toDayInput(toDayForm(before));
  const now = toDayInput(value);
  return Object.fromEntries(
    Object.entries(now).filter(
      ([key, next]) => JSON.stringify(next) !== JSON.stringify(was[key as keyof DayInput]),
    ),
  );
}
