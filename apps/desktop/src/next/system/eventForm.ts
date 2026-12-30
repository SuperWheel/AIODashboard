import { NO_REPEAT, sameRepeat, type RepeatRule } from "../model/repeat";
import { addDays } from "../model/day";
import type { TodoFormValue } from "../sheet";
import type { SystemLimits } from "../sheet/types";
import { eventColor } from "./events";
import type { EventDetail, EventForm, EventScope } from "./exportTypes";
import type { SystemEvent } from "./types";

export type PanelValue = Pick<TodoFormValue, "kind" | "title" | "location" | "schedule" | "repeat" | "reminders" | "color">;

const ruleOf = (form: EventForm): RepeatRule =>
  ({ unit: form.repeat, interval: form.repeat_interval, weekdays: form.repeat_weekdays });

/** 正好半夜结束的，系统日历那边算前一天的 00:00，面板里是第二天的 00:00。这是差的天数。 */
const midnight = (all_day: boolean, end_time: string | null | undefined) => (!all_day && end_time === "00:00" ? 1 : 0);

/** 系统日程换成日程面板的取值。只改这一次时没有重复可选。 */
export function toPanel(form: EventForm, scope: EventScope, event: Pick<SystemEvent, "color">): PanelValue {
  return {
    kind: "event",
    title: form.title,
    location: form.location,
    schedule: {
      start: { day: form.start_day, time: form.all_day ? null : form.start_time },
      end: { day: addDays(form.end_day, midnight(form.all_day, form.end_time)), time: form.all_day ? null : form.end_time },
      all_day: form.all_day,
    },
    repeat: scope === "once" ? NO_REPEAT : ruleOf(form),
    reminders: form.reminders,
    color: eventColor(event),
  };
}

const spanOf = ({ start, end, all_day }: TodoFormValue["schedule"]) =>
  [start?.day, start?.time ?? null, end?.day, end?.time ?? null, all_day].join();

/** 面板的取值换回要提交的内容。没动过的照原样带回去，系统日历里就不会改到它们。 */
export function toEventForm(form: EventForm, before: PanelValue, after: PanelValue): EventForm {
  const next = { ...form };
  if (after.title.trim() !== before.title.trim()) next.title = after.title.trim();
  if (after.location.trim() !== before.location.trim()) next.location = after.location.trim();
  const { start, end, all_day } = after.schedule;
  if (spanOf(after.schedule) !== spanOf(before.schedule) && start?.day && end?.day) {
    Object.assign(next, {
      all_day,
      start_day: start.day, start_time: all_day ? null : start.time ?? null,
      end_day: addDays(end.day, -midnight(all_day, end.time)), end_time: all_day ? null : end.time ?? null,
    });
  }
  if (!sameRepeat(after.repeat, before.repeat)) {
    next.repeat = after.repeat.unit;
    next.repeat_interval = after.repeat.interval;
    next.repeat_weekdays = [...after.repeat.weekdays];
  }
  if (String(after.reminders) !== String(before.reminders)) next.reminders = after.reminders;
  return next;
}

export const sameForm = (a: EventForm, b: EventForm) => JSON.stringify(a) === JSON.stringify(b);

/** 面板里哪几项不能改，写明原因。 */
export function limitsOf(detail: EventDetail, scope: EventScope): SystemLimits {
  return {
    hideRepeat: detail.repeating && scope === "once",
    timeLocked: detail.repeating && scope === "series" && detail.rule_locked
      ? "这种重复规则 AIOlist 写不出来。要改时间，请选「只改这一次」，或到系统日历里改"
      : null,
    remindLocked: detail.remind_locked
      ? "系统日历里的提醒 AIOlist 写不全，要改请到系统日历里改"
      : null,
  };
}

const CHANGED_TEXT: Record<string, string> = {
  title: "标题", location: "地点", all_day: "时间", start_day: "时间", start_time: "时间", end_day: "时间",
  end_time: "时间", time: "时间", schedule: "时间", reminders: "提醒", remind: "提醒", repeat: "重复",
  repeat_interval: "重复", repeat_weekdays: "重复",
};

/** 存好之后的提示。系统日历存下的和填的不一样时，说清楚是哪几项。 */
export function savedText(changed: readonly string[]): string {
  if (changed.length === 0) return "已改到系统日历";
  const names = [...new Set(changed.map((name) => CHANGED_TEXT[name] ?? "有的内容"))].join("、");
  return `已改到系统日历。${names}和你填的不一样，以系统日历存下的为准`;
}
