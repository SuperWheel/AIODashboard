import { currentTime } from "../model/clock";
import { addDays, localDay } from "../model/day";
import { createSampleHub } from "./hub/sample";
import { createSampleExport, exportFromAddress, type ExportScenario } from "./sampleExport";
import type {
  Access, CalendarList, ConnectorDetail, ConnectorInfo, ConnectorPatch, ConnectorSettings, ConnectorState,
  ReminderStatus, SystemCalendar, SystemEvent, SystemSource,
} from "./types";

/** 地址栏 ?demo&system=… 能看的情况。缺省是没开启，可以从头走一遍 */
export type Scenario =
  | "off" | "on" | "needs_permission" | "mobile_only" | "error"
  /** 第一次拒绝，第二次起系统不再弹窗；blocked 去系统设置才打得开 */
  | "denied" | "blocked"
  /** 已连接，但没有修改日历的权限；write_blocked 去系统设置才打得开 */
  | "readonly" | "write_blocked"
  | "paused"
  | "empty" | "reselect"
  /** 有错过的提醒 */
  | "missed";

const CALENDARS: SystemCalendar[] = [
  ["11", "工作", "work@example.com", "#2f7fd8", true],
  ["12", "个人", "me@example.com", "#c4588f", true],
  // 有的手机给的是系统内部的名字
  ["13", "calendar_displayname_local", "account_name_local", "#c08424", true],
  ["14", "中国节假日", "holiday@example.com", "#d2553b", false],
  ["15", "通讯录里的生日", "", "#ffd666", false],
  ["16", "钉钉日历", "me@example.com", "#3a8bff", false],
].map(([id, name, account_name, color, writable]) => ({
  id, name, account_name, color, writable,
  account_type: "sample", visible: true, primary: id === "11", dingtalk: id === "16",
}) as SystemCalendar);

const at = (day: string, time: string) => new Date(`${day}T${time}:00`).getTime();

export function sampleEvents(today: string): SystemEvent[] {
  const make = (
    id: string, calendar: SystemCalendar, title: string, location: string | null,
    [start_day, start_time]: [string, string?], [end_day, end_time]: [string, string?],
  ): SystemEvent => {
    const begin = at(start_day, start_time ?? "00:00");
    const end = at(end_day, end_time ?? "24:00");
    return {
      key: `${id}:${begin}`, event_id: id, calendar_id: calendar.id, calendar_name: calendar.name,
      title, location, color: calendar.color, all_day: !start_time,
      start_day, start_time: start_time ?? null, end_day, end_time: end_time ?? null, begin, end,
      state: "upcoming",
    };
  };
  const [work, mine, home, holiday, , dingtalk] = CALENDARS;
  const next = addDays(today, 1);
  return [
    make("101", work, "部门年终总结", "三楼大会议室", [today, "09:30"], [today, "10:30"]),
    make("102", work, "和设计组对首页改版，顺便把下个季度的排期一起定下来", "望京 SOHO T1 28 层 2805 会议室", [today, "14:00"], [today, "15:30"]),
    make("103", mine, "夜车去杭州", "北京南站", [today, "21:40"], [next, "07:12"]),
    make("104", home, "爸妈来北京", null, [addDays(today, -1)], [addDays(today, 2)]),
    make("105", holiday, "休", null, [next], [next]),
    make("106", work, "周会", "线上", [addDays(today, 3), "10:00"], [addDays(today, 3), "11:00"]),
    make("107", dingtalk, "项目周例会", "钉钉视频会议", [next, "11:00"], [next, "11:30"]),
  ];
}

/** 在浏览器里看界面用的示例，只留在内存里，不会真的请求权限。 */
export function createSampleSystemSource(
  scenario: Scenario = fromAddress(), exporting: ExportScenario = exportFromAddress(),
): SystemSource {
  const gone = new Set<string>();
  const edits = new Map<string, Partial<SystemEvent>>();
  const allEvents = () => sampleEvents(localDay(currentTime()))
    .filter((e) => !gone.has(e.event_id)).map((e) => ({ ...e, ...edits.get(e.key) }));
  const short = scenario === "readonly" || scenario === "write_blocked";
  const on = short || ["on", "needs_permission", "error", "reselect"].includes(scenario);
  let access: Access = ["off", "denied"].includes(scenario) ? "unasked"
    : scenario === "blocked" ? "blocked"
      : scenario === "needs_permission" ? "denied" : "granted";
  let settings: ConnectorSettings = {
    show: on, assistant: false, calendars: (on && scenario !== "reselect") || scenario === "paused" ? ["11", "12", "13"] : [],
    needs_reselect: scenario === "reselect",
  };
  let reminder: ReminderStatus = {
    supported: scenario !== "mobile_only",
    access: short || ["on", "missed"].includes(scenario) ? "granted" : scenario === "blocked" ? "blocked" : "unasked",
    exact: scenario === "on", scheduled: 0, next: null,
  };
  let missed = scenario === "missed";

  const state = (): ConnectorState => {
    if (scenario === "mobile_only") return "mobile_only";
    if (!settings.show) return "off";
    if (access !== "granted") return "needs_permission";
    return scenario === "error" ? "error" : "on";
  };
  const calendarInfo = (): ConnectorInfo => ({
    id: "system_calendar", name: "系统日历", summary: "在 AIOlist 里查看手机日历的日程",
    state: state(), note: null,
  });
  const detail = (): ConnectorDetail => ({ ...calendarInfo(), settings });
  const list = (): CalendarList => {
    const calendars = access === "granted" && scenario !== "empty" ? CALENDARS : [];
    return { access, calendars, suggested: calendars.filter((c) => c.writable).map((c) => c.id) };
  };
  const request = () => {
    if (scenario === "denied") access = access === "unasked" ? "denied" : "blocked";
    else if (access !== "blocked") access = "granted";
    return access;
  };
  const setConnector = async (_: string, patch: ConnectorPatch) => {
    settings = { ...settings, ...patch, ...(patch.calendars && { needs_reselect: false }) };
    return detail();
  };
  const exports = createSampleExport(scenario === "mobile_only" ? "mobile_only" : exporting, CALENDARS, allEvents, (id) => void gone.add(id),
    (key, patch) => void edits.set(key, { ...edits.get(key), ...patch }));
  const { hub, disableExport, openedSettings } = createSampleHub(exports, {
    phase: scenario === "mobile_only" ? "mobile_only" : scenario === "paused" ? "paused" : on ? "connected" : "available",
    write: scenario === "readonly" ? "denied" : scenario === "write_blocked" ? "blocked" : null,
    detail, request, access: () => access,
    allow: () => void (access = "granted"),
    set: (patch) => void setConnector("", patch),
    suggested: () => list().suggested,
  });
  return {
    ...exports, ...hub, disableExport,
    connectors: async () => [calendarInfo(), {
      id: "system_todo", name: "系统待办", summary: "连接手机上的待办清单", state: "unsupported",
      note: "还不支持",
    }],
    connector: async () => detail(),
    setConnector,
    calendars: async () => list(),
    events: async (from, to) => {
      if (state() !== "on") return { state: state(), events: [] };
      const events = allEvents().filter(
        (e) => settings.calendars.includes(e.calendar_id) && e.start_day <= to && e.end_day >= from,
      );
      return { state: "on", events };
    },
    openEvent: async () => {},
    openSettings: async (kind) => {
      if (kind === "app") openedSettings();
    },
    reminderStatus: async () => reminder,
    requestReminder: async () => {
      if (reminder.access !== "blocked") {
        reminder = { ...reminder, access: scenario === "denied" ? "blocked" : "granted" };
      }
      return reminder;
    },
    refreshReminders: async () => reminder,
    takeMissed: async () => {
      const count = missed ? 3 : 0;
      missed = false;
      return { count, titles: count ? ["交电费", "给爸妈打电话问体检结果出来了没有", "取快递"] : [] };
    },
    takeOpened: async () => null,
  };
}

const SCENARIOS: readonly Scenario[] = [
  "off", "on", "needs_permission", "mobile_only", "error", "denied", "blocked", "readonly", "write_blocked", "paused",
  "empty", "reselect", "missed",
];
function fromAddress(): Scenario {
  const wanted = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("system");
  return SCENARIOS.find((s) => s === wanted) ?? "off";
}
