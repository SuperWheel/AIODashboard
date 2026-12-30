import type { SpecialDay } from "../days/types";
import type { RowKey } from "../settings/catalog";
import type { PageKey } from "../shell/pages";
import type { Schedule, TodoRepeat } from "../api/types";
import { dueAt } from "../model/schedule";
import { normalizeHex } from "../sheet/color";
import { MAX_REMIND_MINUTES, MAX_REMINDERS } from "../sheet/remind";
import { convertSchedule, draftOf, setEndDay, toSchedule } from "../sheet/schedule";
import type { DayRemind } from "../sheet/types";
import type { RepeatRule } from "../model/repeat";
import type { StatsScope } from "../stats/types";

/**
 * 应用内地址 aiolist://…，助手的卡片用它带用户去某个地方。
 * 地址只能打开界面，不能触发任何写入：新建面板只预填，仍要用户自己点保存。
 */
export type LinkTarget =
  | { to: "home" | "days" }
  | { to: "todo"; q?: string }
  | { to: "calendar"; day?: string }
  | { to: "stats"; scope?: StatsScope }
  | { to: "settings"; row?: RowKey }
  | { to: "todo_detail"; id: string }
  | { to: "special_day"; id: string }
  | ({ to: "new_todo"; title: string; schedule: Schedule | null; children?: string[] } & TodoExtras)
  | ({ to: "new_event"; title: string; schedule: Schedule | null; color?: string } & TodoExtras)
  | ({ to: "new_day"; kind: SpecialDay["kind"]; name: string; day: string | null; repeat: SpecialDay["repeat"] | null } & DayExtras);

/** 021：地址里写了才有，没写的用面板自己的默认值 */
export interface TodoExtras {
  repeat?: RepeatRule;
  tag?: string;
  /** 提前几分钟，0 是准时；升序、不重复 */
  reminders?: number[];
  location?: string;
  notes?: string;
  links?: string[];
}
export interface DayExtras {
  /** null 是写明了不提醒 */
  remind?: DayRemind | null;
  color?: string;
  notes?: string;
}

/** 「模型服务」「连接」和系统日历的详情是单独一页，其余是同一页里的分组，落在组里的第一行 */
const SETTING_ROWS = new Map<string, RowKey>([
  ["model", "model_service"],
  ["sync", "status"],
  ["appearance", "accent"],
  ["data", "version"],
  ["system", "system"],
  ["calendar", "system_export"],
  ["reminder", "reminder_access"],
]);
const SCOPES: readonly StatsScope[] = ["week", "month", "year"];
const REPEATS: readonly TodoRepeat[] = ["none", "daily", "weekly", "monthly", "yearly"];
const DAY_KINDS: readonly SpecialDay["kind"][] = ["birthday", "anniversary", "countdown"];

/** 真实存在的 YYYY-MM-DD，否则为 null */
function readDay(text: string | null | undefined): string | null {
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00Z`);
  // 首尾两年翻到相邻月份会算出五位数的年份
  if (text < "0002" || text >= "9999") return null;
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text ? text : null;
}

/** 「2026-12-31」或「2026-12-31T15:00」；时间写错时只留日期 */
function readMoment(text: string | null): { day: string; time: string | null } | null {
  const [date, clock] = (text ?? "").split("T");
  const day = readDay(date);
  return day === null ? null : { day, time: /^([01]\d|2[0-3]):[0-5]\d$/.test(clock ?? "") ? clock : null };
}

/** 起止都给了的。只有开始时补上结束，和后端一致；没有开始就当没给时间。 */
function readSpan(query: URLSearchParams): Schedule | null {
  const allDay = query.get("all_day") === "1";
  const read = (key: string) => {
    const moment = readMoment(query.get(key));
    return moment && allDay ? { ...moment, time: null } : moment;
  };
  const start = read("start");
  const end = read("end");
  if (!start) return null;
  // 结束不晚于开始的，当作没给结束
  if (!end || `${end.day}T${end.time ?? "24"}` <= `${start.day}T${start.time ?? ""}`) {
    return convertSchedule(dueAt(start.day, start.time), "event");
  }
  // 只有一头写了钟点时，另一头按面板的办法补上
  return toSchedule(setEndDay(draftOf({ start, end, all_day: allDay }), end.day));
}

/** 到期时间。旧地址里只写了开始或结束的，也当作到期；时段不再认。 */
function readDue(query: URLSearchParams): Schedule | null {
  const due = ["due", "end", "start"].map((key) => readMoment(query.get(key))).find((moment) => moment !== null);
  return due ? dueAt(due.day, due.time) : null;
}

/** 可以写几个，也可以逗号分隔。写错的、超过 366 天的、第 5 个以后的丢掉。 */
function readReminders(query: URLSearchParams): number[] {
  const minutes = query.getAll("remind")
    .flatMap((text) => text.split(","))
    .filter((text) => /^\d{1,6}$/.test(text) && Number(text) <= MAX_REMIND_MINUTES)
    .map(Number);
  return [...new Set(minutes)].slice(0, MAX_REMINDERS).sort((a, b) => a - b);
}

function readTodoExtras(query: URLSearchParams): TodoExtras {
  const repeat = readRepeat(query);
  const reminders = readReminders(query);
  const [tag, location, notes] = [query.get("tag"), query.get("location"), query.get("notes")];
  const links = query.getAll("link").filter(isWebUrl);
  return {
    ...(repeat && { repeat }),
    ...(tag && /^tag_[\w-]+$/.test(tag) && { tag }),
    ...(reminders.length > 0 && { reminders }),
    ...(location && { location }),
    ...(notes && { notes }),
    ...(links.length > 0 && { links }),
  };
}

function readNewEvent(query: URLSearchParams): LinkTarget {
  const color = normalizeHex(query.get("color") ?? "");
  return {
    to: "new_event", title: query.get("title") ?? "", schedule: readSpan(query), ...(color && { color }), ...readTodoExtras(query),
  };
}

function readNewTodo(query: URLSearchParams): LinkTarget {
  const children = query.getAll("child").filter((t) => t.trim());
  const [start, end] = ["start", "end"].map((key) => readMoment(query.get(key)));
  // 旧地址里起止都写的是日程；带子任务的只能是待办
  if (!query.has("due") && children.length === 0 && start && end) {
    const reversed = `${end.day}T${end.time ?? "24"}` < `${start.day}T${start.time ?? ""}`;
    if (!reversed) return readNewEvent(query);
    query.delete("end");
  }
  return {
    to: "new_todo", title: query.get("title") ?? "", schedule: readDue(query),
    ...(children.length > 0 && { children }), ...readTodoExtras(query),
  };
}

const isWebUrl = (text: string) => /^https?:\/\/[^\s/]/i.test(text);

/** 「1@09:00」是提前一天的九点，可以有几个；「none」是不提醒。面板上几个提醒共用一个时刻，取第一个的。 */
function readDayRemind(query: URLSearchParams): DayRemind | null | undefined {
  const all = query.getAll("remind");
  if (all.includes("none")) return null;
  const marks = all.flatMap((text) => {
    const [, days, time] = /^(\d{1,2})@((?:[01]\d|2[0-3]):[0-5]\d)$/.exec(text) ?? [];
    return days && time && Number(days) <= 30 ? [{ days: Number(days), time }] : [];
  });
  if (marks.length === 0) return undefined;
  return { days_before: [...new Set(marks.map((m) => m.days))].sort((a, b) => b - a), time: marks[0].time };
}

function readDayExtras(query: URLSearchParams): DayExtras {
  const remind = readDayRemind(query);
  const color = normalizeHex(query.get("color") ?? "");
  const notes = query.get("notes");
  return { ...(remind !== undefined && { remind }), ...(color && { color }), ...(notes && { notes }) };
}

/** 规则认得，间隔或周几写错时按默认的算 */
function readRepeat(query: URLSearchParams): RepeatRule | null {
  const unit = REPEATS.find((r) => r === query.get("repeat"));
  if (!unit) return null;
  const interval = query.get("repeat_interval") ?? "";
  const days = query.get("repeat_weekdays") ?? "";
  return {
    unit,
    interval: unit !== "none" && /^[1-9]\d?$/.test(interval) ? Number(interval) : 1,
    weekdays: unit === "weekly" && /^[1-7](,[1-7])*$/.test(days) ? [...new Set(days.split(",").map(Number))].sort() : [],
  };
}

/** 认不出是哪个页面时返回 null；页面认得、后面写错的，回到那个页面。 */
export function parseLink(url: string): LinkTarget | null {
  // 各内核对自定义协议的 URL 解析不一致，这里自己拆
  const match = /^aiolist:\/\/([^?#]*)(?:\?([^#]*))?/i.exec(url.trim());
  if (!match) return null;
  let path: string[];
  try {
    path = match[1].split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const [head, rest] = path;
  const query = new URLSearchParams(match[2] ?? "");
  switch (head) {
    case "overview":
    case "home":
      return { to: "home" };
    case "todo":
      if (rest) return { to: "todo_detail", id: rest };
      return { to: "todo", ...(query.get("q") && { q: query.get("q")! }) };
    case "days":
      return rest ? { to: "special_day", id: rest } : { to: "days" };
    case "calendar": {
      const day = readDay(query.get("day"));
      return { to: "calendar", ...(day && { day }) };
    }
    case "stats": {
      const scope = SCOPES.find((s) => s === query.get("scope"));
      return { to: "stats", ...(scope && { scope }) };
    }
    case "settings": {
      const row = SETTING_ROWS.get(rest);
      return { to: "settings", ...(row && { row }) };
    }
    case "new":
      if (rest === "todo") return readNewTodo(query);
      if (rest === "event") return readNewEvent(query);
      if (rest === "special-day") {
        return {
          to: "new_day",
          kind: DAY_KINDS.find((k) => k === query.get("kind")) ?? "birthday",
          name: query.get("name") ?? "",
          day: readDay(query.get("day")),
          repeat: (["yearly", "none"] as const).find((r) => r === query.get("repeat")) ?? null,
          ...readDayExtras(query),
        };
      }
      return null;
    default:
      return null;
  }
}

/** 目标在哪个页面上；null 是不用换页 */
export function pageOf(target: LinkTarget): PageKey | null {
  switch (target.to) {
    case "todo_detail":
      return "todo";
    case "days":
      return "home";
    case "special_day":
    case "new_todo":
    case "new_event":
    case "new_day":
      return null;
    default:
      return target.to;
  }
}
