import { currentTime } from "../model/clock";
import { addDays, localDay, weekdayIndex } from "../model/day";
import type {
  EventDetail, EventForm, ExportItem, ExportItemInfo, ExportPreview, ExportSource, ExportStatus, FoundDay, ItemRef,
  WithdrawPreview,
} from "./exportTypes";
import { itemKey } from "./exportTypes";
import type { Access, SystemCalendar, SystemEvent } from "./types";

/** 地址栏 ?demo&export=… 能看的情况。缺省是没开启，可以从头走一遍 */
export type ExportScenario =
  | "off" | "on"
  /** 默认日历定不下来 */
  | "choose"
  /** 点「确认写入」时内容变过一次 */
  | "changed"
  | "nothing" | "denied" | "blocked" | "needs_permission" | "error" | "disconnected"
  /** 整个日历读到 0 条 */
  | "empty"
  /** 一次不见了 4 条 */
  | "missing"
  | "deletes" | "conflicts" | "notes"
  /** 比对时发现系统里删了 2 条 */
  | "deleted"
  /** 每条待办都当成由系统日程转来的 */
  | "converted"
  /** 这台手机没有闹钟提醒 */
  | "no_alarm"
  /** 写入开着，还有 3 条没写进去 */
  | "unwritten"
  /** 没开写入，以前写进去的待办还在 */
  | "withdraw"
  /** 只开了「读入特殊日」，几种要决定的事都有 */
  | "days"
  /** 系统日历里没有特殊日 */
  | "days_empty"
  /** 改系统日程：系统日历改写了地点；打开以后系统里又变过 */
  | "edit_changed" | "edit_stale"
  /** 默认日历是钉钉的；除了它没有别的能写；已经写到钉钉的日历 */
  | "dingtalk" | "dingtalk_only" | "dingtalk_paused"
  | "mobile_only";

const SCENARIOS: readonly ExportScenario[] = [
  "off", "on", "choose", "changed", "nothing", "denied", "blocked", "needs_permission", "error", "disconnected",
  "empty", "missing", "deletes", "conflicts", "notes", "deleted", "converted", "no_alarm", "mobile_only",
  "unwritten", "withdraw", "days", "days_empty", "edit_changed", "edit_stale",
  "dingtalk", "dingtalk_only", "dingtalk_paused",
];
export function exportFromAddress(): ExportScenario {
  const wanted = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("export");
  return SCENARIOS.find((s) => s === wanted) ?? "off";
}

const same = (a: ItemRef) => (b: ItemRef) => itemKey(a) === itemKey(b);

const at = (day: string, time: string) => new Date(`${day}T${time}:00`).getTime();

/** 编辑面板的内容。101 每周一次；106 的重复规则、103 的提醒 AIOlist 写不全 */
function formOf(event: SystemEvent): EventForm {
  const weekly = event.event_id === "101";
  return {
    title: event.title, location: event.location ?? "", all_day: event.all_day,
    start_day: event.start_day, start_time: event.start_time, end_day: event.end_day, end_time: event.end_time,
    reminders: weekly ? [15] : [],
    repeat: weekly ? "weekly" : "none", repeat_interval: 1, repeat_weekdays: weekly ? [weekdayIndex(event.start_day) + 1] : [],
  };
}

/** 只留在内存里的示例，不会真的写日历。gone 收到被删掉的系统日程的编号，edited 收到改过的内容。 */
export function createSampleExport(
  scenario: ExportScenario, calendars: readonly SystemCalendar[], events: () => SystemEvent[], gone: (id: string) => void,
  edited: (key: string, patch: Partial<SystemEvent>) => void,
): ExportSource {
  const today = localDay(currentTime());
  const make = (id: string, title: string, days: number, time: string | null = null, repeat = false): ExportItem =>
    ({ kind: "todo", id, title, day: addDays(today, days), time, repeat });
  const items = [
    make("a", "评测结果评审会", 0, "16:30"),
    { ...make("b", "爸爸生日", 41, null, true), kind: "special_day" as const },
    make("c", "和导师开会", 1, "15:00"),
    make("d", "看牙医", 1),
    make("e", "组会", 2, "10:00", true),
    make("f", "体检", 3),
    make("g", "跨年聚餐", 5, "18:30"),
  ];
  const duplicate = [make("h", "看电影", 0, "19:30"), make("i", "晨跑", 1, "07:00", true)];
  const writable = calendars.filter((c) => c.writable);
  const [work] = calendars;
  const running = ![
    "off", "choose", "changed", "nothing", "denied", "blocked", "mobile_only", "withdraw", "days", "days_empty",
    "dingtalk", "dingtalk_only",
  ].includes(scenario);

  let access: Access = scenario === "blocked" ? "blocked" : running ? "granted" : "unasked";
  let stale = scenario === "changed";
  let fresh = scenario === "deleted";
  let turn = 0;
  let calendar = scenario === "dingtalk_paused" ? calendars.find((c) => c.dingtalk)! : running ? work : null;
  let status: ExportStatus = {
    state: scenario === "mobile_only" ? "mobile_only" : running ? "on" : "off",
    paused: null, calendar, system_rings: true, linked: running ? 12 : 0, waiting: 0, failed: 0,
    missing: [], deletes: [], conflicts: [], notes: [],
    unwritten: scenario === "unwritten" ? 3 : 0, withdraw: scenario === "withdraw" ? 4 : 0,
    days: { on: scenario === "days", count: scenario === "days" ? 3 : 0 },
  };
  const patch = (part: Partial<ExportStatus>) => (status = { ...status, ...part });
  if (scenario === "needs_permission") patch({ state: "needs_permission" });
  if (scenario === "error") patch({ state: "paused", paused: "unavailable" });
  if (scenario === "disconnected") patch({ state: "paused", paused: "disconnected" });
  if (scenario === "empty") patch({ state: "paused", paused: "empty" });
  if (scenario === "dingtalk_paused") patch({ state: "paused", paused: "dingtalk", unwritten: 2 });
  if (scenario === "missing") patch({ missing: items.slice(2, 6) });
  const born = (id: string, title: string, days: number): ExportItem => ({ ...make(id, title, days, null, true), kind: "special_day" });
  if (scenario === "days") {
    patch({
      missing: [born("m1", "结婚纪念日", 18), born("m2", "外婆生日", 60), born("m3", "小姨生日", 75)],
      deletes: [born("x", "入职纪念日", 30)],
      conflicts: [{
        id: "k1", item: born("k", "爸爸生日", 41), field: "title", ours: "爸爸生日", system: "爸爸 60 岁生日", created_at: new Date().toISOString(),
      }],
      notes: [{ item: born("n", "二十九号生日", 60), note: "february_gap" }],
    });
  }
  if (scenario === "deletes") patch({ deletes: [make("x", "部门年终总结", 0, "09:30"), make("y", "周会", 3, "10:00", true)] });
  if (scenario === "conflicts") {
    const at = new Date().toISOString();
    patch({
      conflicts: [
        { id: "k1", item: items[2], field: "time", ours: "12月27日 15:00", system: "12月27日 16:00", created_at: at },
        { id: "k2", item: items[6], field: "title", ours: "跨年聚餐", system: "跨年聚餐（订好了海底捞）", created_at: at },
      ],
    });
  }
  if (scenario === "notes") {
    patch({
      waiting: 2, failed: 1,
      notes: [{ item: items[4], note: "occurrence_removed" }, { item: items[0], note: "alarm_unavailable" }],
    });
  }

  const preview = (id?: string): ExportPreview => {
    const nothing = scenario === "nothing";
    const base: ExportPreview = {
      token: null, calendar: null, choices: writable, blocked: null, write: [], with_reminders: 0, skipped: [], duplicates: [],
      claims: 0, remove: 0,
    };
    if (scenario === "choose" && !id) return base;
    if (scenario.startsWith("dingtalk") && !id) {
      return { ...base, blocked: "dingtalk", choices: scenario === "dingtalk_only" ? [] : writable };
    }
    calendar = writable.find((c) => c.id === id) ?? work;
    if (nothing) return { ...base, token: `t${++turn}`, calendar };
    return {
      ...base, token: `t${++turn}`, calendar, choices: [],
      write: turn > 1 && scenario === "changed" ? items.slice(1) : items, with_reminders: 5,
      skipped: [
        ...["读书会", "小组例会", "课题讨论"].map((title, i) => ({ item: { ...make(`s${i}`, title, 0, null, true) }, reason: "invalid_repeat" })),
        ...["期末考试", "部门聚餐"].map((title, i) => ({ item: make(`p${i}`, title, -2), reason: "past" })),
        ...duplicate.map((item) => ({ item, reason: "duplicate" })),
      ],
      duplicates: duplicate.map((item) => ({ item, matches: [item.title] })),
      claims: 0, remove: 2,
    };
  };

  const found: FoundDay[] = [
    { key: "f1", name: "妈妈生日", kind: "birthday", day: "1974-12-31", calendar_name: calendars[1].name, readonly: false, matches: "妈妈生日" },
    { key: "f2", name: "结婚纪念日", kind: "anniversary", day: "2021-05-20", calendar_name: calendars[2].name, readonly: false, matches: null },
    { key: "f3", name: "表哥的生日", kind: "birthday", day: "1996-08-09", calendar_name: calendars[4].name, readonly: true, matches: null },
  ];
  const settleDeletes = (list: ItemRef[]) => patch({ deletes: status.deletes.filter((item) => !list.some(same(item))) });
  /** 由系统日程转来的待办 */
  const converted = new Set<string>();
  let detail: { event: SystemEvent; token: string } | null = null;
  const seen = (token: string) => {
    if (detail?.token !== token) throw new Error("calendar_unavailable");
    return detail.event;
  };

  return {
    exportStatus: async () => status,
    async requestExport() {
      if (scenario === "denied") access = access === "unasked" ? "denied" : "blocked";
      else if (access !== "blocked") access = "granted";
      if (scenario === "needs_permission" && access === "granted") patch({ state: "on" });
      return { access, write: access };
    },
    previewExport: async (id) => preview(id),
    async confirmExport(_, include) {
      if (stale) {
        stale = false;
        throw new Error("preview_changed");
      }
      const count = (scenario === "nothing" ? 0 : items.length) + include.length;
      return patch({ state: "on", calendar, linked: 0, waiting: count });
    },
    disableExport: async () => patch({ state: "off", paused: null, calendar: null, linked: 0, waiting: 0, failed: 0, unwritten: 0 }),
    async syncExport() {
      const deleted = fresh ? items.slice(0, 2) : [];
      fresh = false;
      return { deleted, changed: deleted.length > 0, status: patch({ linked: status.linked + status.waiting, waiting: 0 }) };
    },
    decideMissing: async () => patch({ missing: [] }),
    rewriteExport: async () => patch({ state: "on", paused: null, linked: 0, waiting: items.length }),
    restoreDeleted: async (list) => patch({ waiting: status.waiting + list.length }),
    revertConflict: async (id) => patch({ conflicts: status.conflicts.filter((c) => c.id !== id) }),
    exportItem: async (_, id): Promise<ExportItemInfo> => ({
      linked: running && id !== "", origin: converted.has(id) || scenario === "converted" ? "system" : running && id ? "aiolist" : null,
      note: null, alarm: null, alarm_supported: scenario !== "no_alarm" && scenario !== "mobile_only",
      reminded_by: running ? "system" : scenario === "denied" ? "none" : "aiolist",
    }),
    async eventDetail({ event_id, begin }): Promise<EventDetail> {
      const event = events().find((e) => e.event_id === event_id && e.begin === begin);
      if (!event) throw new Error("calendar_unavailable");
      detail = { event, token: `d${++turn}` };
      const { writable, dingtalk } = calendars.find((c) => c.id === event.calendar_id)!;
      const guests = event_id === "102";
      return {
        token: detail.token, title: event.title, day: event.start_day, time: event.start_time,
        calendar_name: event.calendar_name, writable, dingtalk, has_guests: guests,
        repeating: ["101", "106"].includes(event_id), series: event_id !== "106", can_delete: writable,
        form: formOf(event), can_edit: writable, edit_reason: writable ? null : dingtalk ? "calendar_dingtalk" : "calendar_readonly",
        rule_locked: event_id === "106", remind_locked: event_id === "103",
      };
    },
    async convertEvent(token, scope) {
      const event = seen(token);
      const id = `todo-from-${event.event_id}`;
      if (scope === "series") {
        converted.add(id);
        gone(event.event_id);
      }
      return { id };
    },
    async deleteEvent(token, _, guestsConfirmed) {
      const event = seen(token);
      if (event.event_id === "102" && !guestsConfirmed) return { deleted: false, reason: "calendar_guests" };
      gone(event.event_id);
      return { deleted: true, reason: null };
    },
    async editEvent(token, _, form, guestsConfirmed) {
      const event = seen(token);
      if (scenario === "edit_stale") throw new Error("preview_changed");
      if (event.event_id === "102" && !guestsConfirmed) return { saved: false, reason: "calendar_guests" };
      const { title, location, all_day, start_day, start_time, end_day, end_time } = form;
      edited(event.key, {
        title, location: scenario === "edit_changed" ? location.slice(0, 4) : location, all_day, start_day, start_time, end_day, end_time,
        begin: at(start_day, start_time ?? "00:00"), end: at(end_day, end_time === "00:00" ? "24:00" : end_time ?? "24:00"),
      });
      return { saved: true, changed: scenario === "edit_changed" ? ["location"] : [] };
    },
    confirmDeletes: async (list) => settleDeletes(list),
    keepOriginals: async (list) => settleDeletes(list),
    previewWithdraw: async (): Promise<WithdrawPreview> => ({
      token: status.withdraw > 0 ? `w${++turn}` : null,
      items: status.withdraw === 0 ? [] : [
        make("w1", "把评测结果整理成一页结论", 0, "16:30"), make("w2", "CPA 财管：第 6 章习题 30 道", 0, "20:00"),
        make("w3", "给奶奶打电话", 1), make("w4", "交体检表", 3, null, true),
      ].map(({ kind: _, ...item }, i) => ({ ...item, calendar_name: calendars[i % 2 ? 2 : 0].name })),
      kept: status.withdraw === 0 ? [] : [
        { title: "和导师对一下开题报告", reason: "calendar_guests" }, { title: "取快递", reason: "identity" },
        { title: "交周报", reason: "calendar_dingtalk" },
      ],
    }),
    withdrawTodos: async () => ({ removed: status.withdraw, failed: 0, status: patch({ withdraw: 0 }) }),
    async previewDays() {
      if (scenario === "denied") access = access === "unasked" ? "denied" : "blocked";
      else if (access !== "blocked") access = "granted";
      if (access !== "granted") return { access, token: null, items: [] };
      return { access, token: `s${++turn}`, items: scenario === "days_empty" ? [] : found };
    },
    confirmDays: async (_, skip) =>
      patch({ days: { on: true, count: scenario === "days_empty" ? 0 : found.filter(({ key }) => !skip.includes(key)).length } }),
    disableDays: async () => patch({ days: { on: false, count: 0 } }),
  };
}
