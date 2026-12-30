import { coverColor } from "../days/color";
import { addDays, formatShortDay, localDay, monthOf } from "../model/day";
import { relativeDay } from "../model/schedule";
import type { SystemEvent } from "./types";

/** 系统给的颜色可能很浅，压深到在白底上看得清。 */
export const eventColor = (event: Pick<SystemEvent, "color">) => coverColor(event.color);

/** 标题和地点都是别人写的，只当文字显示。 */
export const eventTitle = (event: Pick<SystemEvent, "title">) => event.title.trim() || "没有标题";

/** 有的手机把系统内部的资源名当成日历名，比如 calendar_displayname_local，用户看不懂。 */
const isResourceName = (name: string) => /^[a-z0-9_.]+$/.test(name) && name.includes("_");
/** 日历的名称，界面上都用它写。 */
export const calendarLabel = (name: string) => (isResourceName(name) ? "手机本地日历" : name);
export const accountLabel = (account: string) => (isResourceName(account) ? "" : account);

/** 每天有哪些，跨天的每天都有。同一天里全天的在前，其余按开始时间。 */
export function eventsByDay(
  events: readonly SystemEvent[],
  from: string,
  to: string,
): ReadonlyMap<string, SystemEvent[]> {
  const days = new Map<string, SystemEvent[]>();
  const sorted = [...events].sort(
    (a, b) => Number(b.all_day) - Number(a.all_day) || a.begin - b.begin || a.end - b.end || a.key.localeCompare(b.key),
  );
  for (const event of sorted) {
    const last = event.end_day < to ? event.end_day : to;
    for (let day = event.start_day > from ? event.start_day : from; day <= last; day = addDays(day, 1)) {
      const list = days.get(day);
      if (list) list.push(event);
      else days.set(day, [event]);
    }
  }
  return days;
}

/** 「接下来」里每条只出现一次，跨天的排在它在这段里的第一天。结束了的不列。 */
export function upcomingEvents(
  byDay: ReadonlyMap<string, SystemEvent[]>, from: string, to: string, now: Date,
): { day: string; event: SystemEvent }[] {
  const seen = new Set<string>();
  const list: { day: string; event: SystemEvent }[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    for (const event of byDay.get(day) ?? []) {
      if (seen.has(event.key) || eventState(event, now) === "ended") continue;
      seen.add(event.key);
      list.push({ day, event });
    }
  }
  return list;
}

/** 读到之后时间还在走，所以按现在重新判断。全天的看日期，过完那天才算结束。 */
export function eventState(event: SystemEvent, now: Date): SystemEvent["state"] {
  if (event.all_day) {
    const today = localDay(now);
    return event.end_day < today ? "ended" : event.start_day > today ? "upcoming" : "now";
  }
  const at = now.getTime();
  if (at < event.begin) return "upcoming";
  return at < event.end ? "now" : "ended";
}

/** 「12月30日–31日」，跨月时两头都写月份。 */
function dayRange(first: string, last: string): string {
  const until = monthOf(first) === monthOf(last) ? `${Number(last.slice(8))}日` : formatShortDay(last);
  return `${formatShortDay(first)}–${until}`;
}

/** 当天内的钟点。结束在当天半夜的写 24:00，写 00:00 会以为是早上。 */
function clockRange({ start_day, end_day, start_time, end_time, begin, end }: SystemEvent): string {
  const till = end_time === "00:00" && start_day === end_day && end > begin ? "24:00" : end_time;
  return [start_time, begin === end ? null : till].filter(Boolean).join("–");
}

/** 不带星期，跨天时两头都要写，一行才放得下 */
const shortDay = (day: string, today: string) =>
  day >= addDays(today, -1) && day <= addDays(today, 1) ? relativeDay(day, today) : formatShortDay(day);

/** 清单里的一行：清单本身就是某一天，当天的只写钟点；跨天的写出从哪天到哪天。 */
export function rowTime(event: SystemEvent, today: string): string {
  const { all_day, start_day, end_day, start_time, end_time } = event;
  if (start_day === end_day) return all_day ? "全天" : clockRange(event);
  if (all_day) return `全天 ${dayRange(start_day, end_day)}`;
  return `${shortDay(start_day, today)} ${start_time ?? ""} – ${shortDay(end_day, today)} ${end_time ?? ""}`;
}

/** 详情里的时间，带日期。 */
export function detailTime(event: SystemEvent, today: string): string {
  const { all_day, start_day, end_day } = event;
  if (start_day !== end_day) return rowTime(event, today);
  return `${relativeDay(start_day, today)} ${all_day ? "全天" : clockRange(event)}`;
}

/** 全天的当天一直都是「进行中」，写出来没有用。 */
export function stateText(event: SystemEvent, now: Date): string {
  const state = eventState(event, now);
  if (state === "ended") return "已结束";
  return state === "now" && !event.all_day ? "进行中" : "";
}
