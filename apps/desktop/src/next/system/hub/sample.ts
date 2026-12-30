import type { ExportSource } from "../exportTypes";
import type { Access, ConnectorDetail, ConnectorPatch } from "../types";
import type { Grant, HubEntry, HubSource, Phase } from "./types";

/** 示例数据里系统日历那一份，由 sample.ts 拿着 */
interface Calendar {
  phase: Phase;
  /** 单独缺修改日历时的状态；null 是跟着读取日历走 */
  write: Access | null;
  detail(): ConnectorDetail;
  access(): Access;
  request(): Access;
  allow(): void;
  set(patch: ConnectorPatch): void;
  suggested(): string[];
}

/** 只留在内存里的示例。地址栏 &more 多画几个连接，看收起和展开。 */
export function createSampleHub(exports: ExportSource, calendar: Calendar) {
  let { phase, write } = calendar;
  /** 写入关掉以后留在系统日历里的条数 */
  let kept = 0;
  const writeAccess = () => (calendar.access() === "granted" ? write ?? "granted" : calendar.access());

  const grants = (): Grant[] => [
    {
      id: "read", name: "读取日历", purpose: "把手机日历里的日程和特殊日显示进来", effect: "现在读不到系统日程",
      icon: "eye", required: true, access: calendar.access(),
    },
    {
      id: "write", name: "修改日历", purpose: "把这里的日程和特殊日写过去，待办不写", effect: "现在只读不写",
      icon: "pencil", required: false, access: writeAccess(),
    },
  ];
  async function entry(): Promise<HubEntry> {
    const { state, linked } = await exports.exportStatus();
    if (state !== "off" && state !== "mobile_only") kept = linked;
    return {
      id: "system_calendar", name: "系统日历", summary: "读写手机日历里的日程和特殊日", glyph: "calendar", note: null,
      phase, state: calendar.detail().state, grants: phase === "mobile_only" ? [] : grants(), written: kept,
    };
  }
  const todo: HubEntry = {
    id: "system_todo", name: "系统待办", summary: "和手机自带的待办互相同步", glyph: "todo", note: "还不支持",
    phase: "unsupported", state: "unsupported", grants: [], written: 0,
  };
  const more: HubEntry[] = typeof location !== "undefined" && new URLSearchParams(location.search).has("more")
    ? ["一", "二", "三", "四", "五", "六"].map((n) => ({
      ...todo, id: `sample_${n}`, name: `示例${n}`, glyph: "link", phase: "connected", state: "on", note: null,
    }))
    : [];

  const hub: HubSource = {
    hub: async () => [await entry(), ...more, todo],
    async requestConnector() {
      if (calendar.access() !== "granted") calendar.request();
      else if (write === "denied") write = null;
      return entry();
    },
    async connect() {
      if (calendar.access() !== "granted") throw new Error("calendar_permission");
      const { show, calendars } = calendar.detail().settings;
      if (!show) calendar.set({ show: true, calendars: calendars.length > 0 ? calendars : calendar.suggested() });
      phase = "connected";
      return entry();
    },
    async stop(_, clear) {
      const { state, days } = await exports.exportStatus();
      if (state !== "off") await disableExport(clear ? "clear" : "keep");
      if (days.on) await exports.disableDays("keep");
      calendar.set({ show: false, assistant: false, ...(clear && { calendars: [] }) });
      phase = clear ? "available" : "paused";
      return entry();
    },
  };
  const disableExport: ExportSource["disableExport"] = async (mode) => {
    await entry();
    const status = await exports.disableExport(mode);
    if (mode === "clear") kept = 0;
    return status;
  };
  return {
    hub, disableExport,
    /** 当作用户在系统设置里都打开了 */
    openedSettings() {
      calendar.allow();
      write = null;
    },
  };
}
