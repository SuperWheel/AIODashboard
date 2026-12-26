import { describe, expect, it } from "vitest";
import type { AssistantPage, DraftItem, SessionSummary } from "./client";
import type { DraftState } from "./state";
import {
  committedTitle,
  draftCounts,
  formatDateTime,
  formatDay,
  formatDuration,
  formatWhen,
  groupSessions,
  pageName,
  pickedItems,
  sessionTime,
} from "./format";

const now = new Date(2026, 11, 29, 23, 59, 59);

describe("本地日期和时间", () => {
  it.each([
    ["2025-12-29", "2025年12月29日"],
    ["2026-12-27", "12月27日"],
    ["2026-12-28", "昨天"],
    ["2026-12-29", "今天"],
    ["2026-12-30", "明天"],
    ["2026-12-31", "后天"],
    ["2027-01-01", "周五"],
    ["2027-01-03", "周日"],
    ["2027-01-04", "周一"],
    ["2027-01-05", "1月5日"],
    ["2027-09-01", "2027年9月1日"],
  ])("从周二深夜看 %s 是%s", (day, expected) => {
    expect(formatDay(day, now)).toBe(expected);
  });

  it("过了午夜即换日，跨年也能显示昨天", () => {
    const midnight = new Date(2027, 0, 1);
    expect(formatDay("2026-12-31", midnight)).toBe("昨天");
    expect(formatDay("2027-01-08", midnight)).toBe("1月8日");
    expect(formatDateTime("2027-01-01T00:00", midnight)).toBe("今天 00:00");
    expect(formatDateTime("2026-12-30T16:00", now)).toBe("明天 16:00");
  });

  it("区分截止、指定时刻、时段和全天", () => {
    const timed = { day: "2026-12-30", time: "15:00" };
    expect(formatWhen({ ...timed, relation: "before" }, now)).toBe("明天 15:00 前");
    expect(formatWhen({ ...timed, relation: "at" }, now)).toBe("明天 15:00");
    expect(formatWhen(timed, now)).toBe("明天 15:00");
    const day = "2027-01-01";
    expect(formatWhen({ day, period: "morning" }, now)).toBe("周五上午");
    expect(formatWhen({ day, period: "afternoon" }, now)).toBe("周五下午");
    expect(formatWhen({ day, period: "evening" }, now)).toBe("周五晚上");
    expect(formatWhen({ day }, now)).toBe("周五");
  });

  it("时长跨午夜和跨年，省略为零的单位", () => {
    const start = "2026-12-31T23:15";
    expect(formatDuration(start, "2027-01-01T00:00")).toBe("45 分钟");
    expect(formatDuration(start, "2027-01-01T00:15")).toBe("1 小时");
    expect(formatDuration(start, "2027-01-01T00:45")).toBe("1 小时 30 分钟");
    expect(formatDuration(start, start)).toBe("0 分钟");
  });
});

describe("草稿摘要", () => {
  const todo: DraftItem = {
    item_id: "a", kind: "todo", op: "create", title: "去体检", when: null,
  };
  const event: DraftItem = {
    item_id: "b", kind: "event", op: "create", title: "开会",
    start: "2026-12-30T15:00", end: "2026-12-30T16:00",
  };
  const update: DraftItem = { ...event, item_id: "c", op: "update", target_id: "meeting" };

  it("新增按待办和日程计数，修改另计", () => {
    const items = [event, todo, { ...todo, item_id: "d" }];
    expect(draftCounts(items)).toBe("2 条待办 · 1 个日程");
    expect(committedTitle(items)).toBe("已加入 2 条待办、1 个日程");
    expect(draftCounts([...items, update])).toBe("2 条待办 · 1 个日程 · 改 1 条");
    expect(committedTitle([...items, update])).toBe("已加入 2 条待办、1 个日程，改了 1 条");
  });

  it("没有新增、只有一类、没有选中时都不留分隔符", () => {
    expect(draftCounts([update])).toBe("改 1 条");
    expect(committedTitle([update])).toBe("已改 1 条");
    expect(draftCounts([event])).toBe("1 个日程");
    expect(committedTitle([todo])).toBe("已加入 1 条待办");
    expect(draftCounts([])).toBe("");
  });

  it("按原顺序保留选中的条目，跳转没有条目", () => {
    const state: DraftState = {
      phase: "pending", excluded: [],
      draft: { kind: "items", draft_id: "d", items: [event, todo, update] },
    };
    expect(pickedItems({ ...state, excluded: ["a"] })).toEqual([event, update]);
    expect(pickedItems({ ...state, excluded: ["a", "b", "c"] })).toEqual([]);
    expect(pickedItems({
      phase: "pending", draft: { kind: "navigate", page: "stats", draft_id: "n" }, excluded: [],
    })).toEqual([]);
  });

  it("五个跳转页面沿用底栏名称", () => {
    const pages: AssistantPage[] = ["overview", "todo", "calendar", "stats", "settings"];
    expect(pages.map(pageName)).toEqual(["总览", "待办", "日历", "统计", "设置"]);
  });
});

describe("历史会话", () => {
  const session = (title: string, date: Date): SessionSummary => ({
    title, session_id: title, updated_at: date.toISOString(), tags: [],
  });
  const early = session("早", new Date(2025, 11, 20));
  const recent = session("近", new Date(2026, 11, 20));
  const yesterday = session("昨", new Date(2026, 11, 28, 23, 59));
  const today = session("今", new Date(2026, 11, 29, 0, 1));

  it("按本地自然日分组，组内升序，不改输入", () => {
    const sessions = [today, recent, yesterday, early];
    expect(groupSessions(sessions, now)).toEqual([
      { label: "更早", sessions: [early, recent] },
      { label: "昨天", sessions: [yesterday] },
      { label: "今天", sessions: [today] },
    ]);
    expect(sessions).toEqual([today, recent, yesterday, early]);
    expect(groupSessions([yesterday], now)).toEqual([{ label: "昨天", sessions: [yesterday] }]);
    expect(groupSessions([], now)).toEqual([]);
  });

  it("今天和昨天显示本地时分，其他日期按需带年", () => {
    expect(sessionTime(today.updated_at, now)).toBe("00:01");
    expect(sessionTime(yesterday.updated_at, now)).toBe("23:59");
    expect(sessionTime(recent.updated_at, now)).toBe("12月20日");
    expect(sessionTime(early.updated_at, now)).toBe("2025年12月20日");
    const yearEnd = new Date(2026, 11, 31, 23, 59).toISOString();
    expect(sessionTime(yearEnd, new Date(2027, 0, 1))).toBe("23:59");
  });
});
