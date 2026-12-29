import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays } from "../model/day";
import { eventState, eventsByDay, rowTime, detailTime, stateText } from "./events";
import { CALENDAR_CHANGED, createEventFeed, MERGE_MS, splitRange } from "./feed";
import type { CalendarRange, ConnectorInfo, ConnectorState, SystemEvent } from "./types";

const TODAY = "2026-12-30";
const at = (day: string, time: string) => new Date(`${day}T${time}:00`).getTime();
const event = (id: string, patch: Partial<SystemEvent> = {}): SystemEvent => ({
  key: id, event_id: id, calendar_id: "1", calendar_name: "工作", title: id, location: null, color: "#2f7fd8",
  all_day: false, start_day: TODAY, start_time: "15:00", end_day: TODAY, end_time: "16:00",
  begin: at(TODAY, "15:00"), end: at(TODAY, "16:00"), state: "upcoming", ...patch,
});
const allDay = (id: string, start_day: string, end_day: string) =>
  event(id, { all_day: true, start_day, end_day, start_time: null, end_time: null, begin: at(start_day, "08:00"), end: at(addDays(end_day, 1), "08:00") });
const night = event("夜车", {
  start_time: "21:40", end_day: "2026-12-31", end_time: "07:12",
  begin: at(TODAY, "21:40"), end: at("2026-12-31", "07:12"),
});

describe("按天分组", () => {
  it("跨天的每天都有，全天的在前，其余按开始时间", () => {
    const days = eventsByDay([event("开会"), night, allDay("爸妈来", "2026-12-29", "2026-12-31")], "2026-12-28", "2027-01-02");
    const names = Object.fromEntries([...days].map(([day, list]) => [day, list.map((e) => e.title)]));
    expect(names).toEqual({
      "2026-12-29": ["爸妈来"], "2026-12-30": ["爸妈来", "开会", "夜车"], "2026-12-31": ["爸妈来", "夜车"],
    });
  });

  it("只给要的那几天，范围外开始或结束的也算", () => {
    const days = eventsByDay([allDay("长假", "2026-12-01", "2027-02-01")], "2026-12-30", "2026-12-31");
    expect([...days.keys()]).toEqual(["2026-12-30", "2026-12-31"]);
  });
});

describe("时间写法", () => {
  it("全天、跨天、半夜结束、只有一个时刻", () => {
    expect(rowTime(event("a"), TODAY)).toBe("15:00–16:00");
    expect(rowTime(event("a", { end_time: "00:00", end: at("2026-12-31", "00:00") }), TODAY)).toBe("15:00–24:00");
    expect(rowTime(event("a", { end_time: "15:00", end: at(TODAY, "15:00") }), TODAY)).toBe("15:00");
    expect(rowTime(allDay("a", TODAY, TODAY), TODAY)).toBe("全天");
    expect(rowTime(allDay("a", "2026-12-29", "2026-12-31"), TODAY)).toBe("全天 12月29日–31日");
    expect(rowTime(allDay("a", "2026-12-29", "2027-01-02"), TODAY)).toBe("全天 12月29日–1月2日");
    expect(rowTime(night, TODAY)).toBe("今天 21:40 – 明天 07:12");
    expect(rowTime(night, "2027-01-05")).toBe("12月30日 21:40 – 12月31日 07:12");
  });

  it("详情里带日期", () => {
    expect(detailTime(event("a"), TODAY)).toBe("今天 15:00–16:00");
    expect(detailTime(allDay("a", "2027-01-02", "2027-01-02"), TODAY)).toBe("1月2日 周六 全天");
  });

  it("状态按现在算，不停在读到的那一刻", () => {
    const states = ["14:59", "15:00", "16:00"].map((time) => eventState(event("a"), new Date(at(TODAY, time))));
    expect(states).toEqual(["upcoming", "now", "ended"]);
    const trip = allDay("a", TODAY, "2026-12-31");
    expect(eventState(trip, new Date(at("2026-12-31", "23:59")))).toBe("now");
    expect(eventState(trip, new Date(at("2027-01-01", "00:00")))).toBe("ended");
    expect(stateText(trip, new Date(at(TODAY, "12:00")))).toBe("");
  });
});

describe("读系统日程", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const flush = () => vi.advanceTimersByTimeAsync(0);

  function harness(state: ConnectorState = "on") {
    const server = { state, events: [event("开会")], down: false };
    const source = {
      connectors: vi.fn(async () => [{ id: "system_calendar", state: server.state } as ConnectorInfo]),
      events: vi.fn(async (_from: string, _to: string): Promise<CalendarRange> => {
        if (server.down) throw new Error("读不出来");
        return { state: server.state, events: server.events };
      }),
    };
    const feed = createEventFeed(source);
    const titles = (day = TODAY) => feed.getSnapshot().byDay.get(day)?.map((e) => e.title) ?? [];
    return { server, source, feed, titles };
  }

  it.each(["off", "mobile_only", "needs_permission", "unsupported"] as const)("%s 时不发日程请求", async (state) => {
    const t = harness(state);
    t.feed.open(TODAY, TODAY);
    await flush();
    t.feed.refresh();
    await vi.advanceTimersByTimeAsync(MERGE_MS);
    expect(t.source.events).not.toHaveBeenCalled();
    expect(t.feed.getSnapshot()).toMatchObject({ state, failed: false });
    expect(t.titles()).toEqual([]);
  });

  it("读取失败时留着上一次的内容并注明，恢复后去掉", async () => {
    const t = harness();
    t.feed.open(TODAY, TODAY);
    await flush();
    expect(t.titles()).toEqual(["开会"]);
    t.server.down = true;
    t.feed.open(TODAY, TODAY);
    await flush();
    expect(t.feed.getSnapshot().failed).toBe(true);
    expect(t.titles()).toEqual(["开会"]);
    // 后端也可能不抛错，只说状态是出错
    t.server.down = false;
    t.server.state = "error";
    t.server.events = [];
    t.feed.open(TODAY, TODAY);
    await flush();
    expect(t.feed.getSnapshot()).toMatchObject({ state: "error", failed: true });
    expect(t.titles()).toEqual(["开会"]);
    t.server.state = "on";
    t.server.events = [event("改期后的会")];
    t.feed.open(TODAY, TODAY);
    await flush();
    expect(t.feed.getSnapshot().failed).toBe(false);
    expect(t.titles()).toEqual(["改期后的会"]);
  });

  it("关掉或撤回权限后，旧内容不留在页面上", async () => {
    const t = harness();
    t.feed.open(TODAY, TODAY);
    await flush();
    t.server.state = "needs_permission";
    t.feed.open(TODAY, TODAY);
    await flush();
    expect(t.titles()).toEqual([]);
    t.server.state = "on";
    t.feed.open(TODAY, TODAY);
    await flush();
    t.feed.clear();
    expect(t.titles()).toEqual([]);
  });

  it("读到一半清空的，那次结果作废", async () => {
    const t = harness();
    t.feed.open(TODAY, TODAY);
    t.feed.clear();
    await flush();
    expect(t.titles()).toEqual([]);
  });

  it("回到前台、切回窗口、系统日历变化挤在一起时只读一次", async () => {
    const t = harness();
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
    const win = new EventTarget();
    const stop = t.feed.watch(doc, win);
    t.feed.open(TODAY, TODAY);
    await flush();
    expect(t.source.events).toHaveBeenCalledTimes(1);
    const nudge = () => {
      doc.dispatchEvent(new Event("visibilitychange"));
      win.dispatchEvent(new Event("focus"));
      for (let i = 0; i < 5; i++) win.dispatchEvent(new Event(CALENDAR_CHANGED));
    };
    nudge();
    await vi.advanceTimersByTimeAsync(MERGE_MS);
    expect(t.source.events).toHaveBeenCalledTimes(2);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(MERGE_MS);
    expect(t.source.events).toHaveBeenCalledTimes(2);
    stop();
    nudge();
    await vi.advanceTimersByTimeAsync(MERGE_MS);
    expect(t.source.events).toHaveBeenCalledTimes(2);
  });

  it("读的途中换了月份，只认后面那个月的", async () => {
    const t = harness();
    t.source.events.mockImplementation(async (from) => ({
      state: "on", events: [event(from, { start_day: from, end_day: from })],
    }));
    t.feed.open("2026-12-01", "2026-12-31");
    t.feed.open("2027-01-01", "2027-01-31");
    await flush();
    expect([...t.feed.getSnapshot().byDay.keys()]).toEqual(["2027-01-01"]);
  });

  it("三个月分段读，每段不超过 62 天，跨段的不重复", async () => {
    const parts = splitRange("2026-11-30", "2027-03-07");
    expect(parts).toEqual([["2026-11-30", "2027-01-30"], ["2027-01-31", "2027-03-07"]]);
    expect(splitRange(TODAY, TODAY)).toEqual([[TODAY, TODAY]]);
    const t = harness();
    t.server.events = [allDay("寒假", "2027-01-30", "2027-02-01")];
    t.feed.open("2026-11-30", "2027-03-07");
    await flush();
    expect(t.source.events.mock.calls).toEqual(parts);
    expect(t.titles("2027-01-31")).toEqual(["寒假"]);
  });
});
