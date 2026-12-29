import { currentTime } from "../model/clock";
import { addDays, localDay } from "../model/day";
import type {
  EventDetail, ExportItem, ExportItemInfo, ExportPreview, ExportSource, ExportStatus, ItemRef,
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
  | "mobile_only";

const SCENARIOS: readonly ExportScenario[] = [
  "off", "on", "choose", "changed", "nothing", "denied", "blocked", "needs_permission", "error", "disconnected",
  "empty", "missing", "deletes", "conflicts", "notes", "deleted", "converted", "no_alarm", "mobile_only",
];
export function exportFromAddress(): ExportScenario {
  const wanted = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("export");
  return SCENARIOS.find((s) => s === wanted) ?? "off";
}

const same = (a: ItemRef) => (b: ItemRef) => itemKey(a) === itemKey(b);

/** 只留在内存里的示例，不会真的写日历。gone 收到被删掉的系统日程的编号。 */
export function createSampleExport(
  scenario: ExportScenario, calendars: readonly SystemCalendar[], events: () => SystemEvent[], gone: (id: string) => void,
): ExportSource {
  const today = localDay(currentTime());
  const make = (id: string, title: string, days: number, time: string | null = null, repeat = false): ExportItem =>
    ({ kind: "todo", id, title, day: addDays(today, days), time, repeat });
  const items = [
    make("a", "把评测结果整理成一页结论", 0, "16:30"),
    make("b", "CPA 财管：第 6 章习题 30 道", 0, "20:00"),
    make("c", "和导师开会", 1, "15:00"),
    make("d", "给奶奶打电话", 1),
    make("e", "组会", 2, "10:00", true),
    make("f", "交体检表", 3),
    make("g", "跨年聚餐", 5, "18:30"),
  ];
  const duplicate = [make("h", "看电影", 0, "19:30"), make("i", "晨跑", 1, "07:00", true)];
  const writable = calendars.filter((c) => c.writable);
  const [work] = calendars;
  const running = !["off", "choose", "changed", "nothing", "denied", "blocked", "mobile_only"].includes(scenario);

  let access: Access = scenario === "blocked" ? "blocked" : running ? "granted" : "unasked";
  let stale = scenario === "changed";
  let fresh = scenario === "deleted";
  let turn = 0;
  let calendar = running ? work : null;
  let status: ExportStatus = {
    state: scenario === "mobile_only" ? "mobile_only" : running ? "on" : "off",
    paused: null, calendar, system_rings: true, linked: running ? 12 : 0, waiting: 0, failed: 0,
    missing: [], deletes: [], conflicts: [], notes: [],
  };
  const patch = (part: Partial<ExportStatus>) => (status = { ...status, ...part });
  if (scenario === "needs_permission") patch({ state: "needs_permission" });
  if (scenario === "error") patch({ state: "paused", paused: "unavailable" });
  if (scenario === "disconnected") patch({ state: "paused", paused: "disconnected" });
  if (scenario === "empty") patch({ state: "paused", paused: "empty" });
  if (scenario === "missing") patch({ missing: items.slice(2, 6) });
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
      token: null, calendar: null, choices: writable, write: [], with_reminders: 0, skipped: [], duplicates: [],
      claims: 0, remove: 0,
    };
    if (scenario === "choose" && !id) return base;
    calendar = writable.find((c) => c.id === id) ?? work;
    if (nothing) return { ...base, token: `t${++turn}`, calendar };
    return {
      ...base, token: `t${++turn}`, calendar, choices: [],
      write: turn > 1 && scenario === "changed" ? items.slice(1) : items, with_reminders: 5,
      skipped: [
        ...["整理书桌", "整理错题本", "买新台灯"].map((title, i) => ({ item: { ...make(`s${i}`, title, 0), day: null }, reason: "undated" })),
        ...["听完审计第 4 讲", "交水电费"].map((title, i) => ({ item: make(`p${i}`, title, -2), reason: "past" })),
        ...duplicate.map((item) => ({ item, reason: "duplicate" })),
      ],
      duplicates: duplicate.map((item) => ({ item, matches: [item.title] })),
      claims: 0, remove: 2,
    };
  };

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
    disableExport: async () => patch({ state: "off", paused: null, calendar: null, linked: 0, waiting: 0, failed: 0 }),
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
      const writable = calendars.find((c) => c.id === event.calendar_id)!.writable;
      const guests = event_id === "102";
      return {
        token: detail.token, title: event.title, day: event.start_day, time: event.start_time,
        calendar_name: event.calendar_name, writable, has_guests: guests,
        // 101 每周一次；106 的规则 AIOlist 写不了
        repeating: ["101", "106"].includes(event_id), series: event_id !== "106", can_delete: writable && !guests,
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
    async deleteEvent(token) {
      gone(seen(token).event_id);
      return { deleted: true, reason: null };
    },
    confirmDeletes: async (list) => settleDeletes(list),
    keepOriginals: async (list) => settleDeletes(list),
  };
}
