import { describe, expect, it } from "vitest";
import type { Schedule } from "../api/types";
import type { CardItem, SessionSummary } from "./client";
import type { DraftState } from "./state";
import {
  committedTitle,
  confirmLabel,
  draftCounts,
  formatDay,
  formatDuration,
  formatSchedule,
  groupSessions,
  itemBefore,
  itemRange,
  pickedItems,
  readable,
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
  });

  it("区分到期、指定时刻、起止和全天", () => {
    const day = "2026-12-30";
    const text = (start: Schedule["start"], end: Schedule["end"], all_day = false) => formatSchedule({ start, end, all_day }, now);
    expect(text(null, { day, time: "15:00" })).toBe("明天 15:00 到期");
    expect(text(null, { day, time: null })).toBe("明天到期");
    expect(text({ day, time: "15:00" }, null)).toBe("明天 15:00");
    expect(text({ day, time: "15:00" }, { day, time: "16:00" })).toBe("明天 15:00–16:00");
    // 旧卡片里还存着时段
    const old = { day, time: null, period: "evening" };
    expect(text(old, null)).toBe("明天晚上");
    expect(text({ day, time: null }, null, true)).toBe("明天 全天");
    expect(text(null, null)).toBe("没有日期");
  });

  it("查询结果里后端写的年月日换成平常的说法", () => {
    expect(readable("2026-12-30 15:00 到期", now)).toBe("明天 15:00 到期");
    expect(readable("2026-12-30 到期", now)).toBe("明天到期");
  });

  it("时长跨午夜和跨年，省略为零的单位", () => {
    const start = "2026-12-31T23:15";
    expect(formatDuration(start, "2027-01-01T00:00")).toBe("45 分钟");
    expect(formatDuration(start, "2027-01-01T00:15")).toBe("1 小时");
    expect(formatDuration(start, "2027-01-01T00:45")).toBe("1 小时 30 分钟");
    expect(formatDuration(start, start)).toBe("0 分钟");
  });
});

describe("卡片摘要", () => {
  const item = (item_id: string, object: string, verb: string, fields: CardItem["fields"] = []): CardItem =>
    ({ item_id, action: "x", object, verb, title: item_id, target_id: null, fields });
  const todo = item("a", "待办", "新建");
  const special = item("b", "特殊日", "新建");
  const change = item("c", "待办", "修改");
  const setting = item("d", "设置", "修改");

  it("合计按动作计数，写入后按动作和对象说清楚", () => {
    const items = [todo, special, change];
    expect(draftCounts(items)).toBe("新建 2 · 修改 1");
    expect(committedTitle(items)).toBe("已加入 1 条待办、1 个特殊日，已修改 1 条待办");
    expect(committedTitle([setting])).toBe("已修改 1 项设置");
    expect(committedTitle([todo, item("e", "日程", "新建")])).toBe("已加入 1 条待办、1 条日程");
    expect(draftCounts([])).toBe("");
  });

  it("主按钮说的就是要做的事", () => {
    expect(confirmLabel([todo, change], false)).toBe("确认加入");
    expect(confirmLabel([special], true)).toBe("确认新建");
    expect(confirmLabel([change], false)).toBe("确认修改");
    expect(confirmLabel([item("e", "待办", "完成")], false)).toBe("确认完成");
    expect(confirmLabel([change, item("e", "待办", "完成")], false)).toBe("确认修改");
  });

  it("起止都有钟点才按日程画，跨天也算得出时长", () => {
    const with_schedule = (value: Schedule) =>
      item("e", "待办", "新建", [{ key: "schedule", label: "时间", type: "schedule", value, text: "", before: null, before_text: null }]);
    const start = { day: "2026-12-29", time: "23:00" };
    expect(itemRange(with_schedule({ start, end: { day: "2026-12-30", time: "00:30" }, all_day: false }), now))
      .toEqual({ start: "今天 23:00", end: "明天 00:30", duration: "1 小时 30 分钟" });
    expect(itemRange(with_schedule({ start, end: null, all_day: false }), now)).toBeNull();
    expect(itemRange(todo, now)).toBeNull();
  });

  it("改了几处就把原来的都列出来，新建没有", () => {
    const field = { key: "k", label: "l", type: "text", value: 1, text: "后", before: 0 } as const;
    expect(itemBefore(item("e", "待办", "修改", [{ ...field, key: "schedule", type: "schedule", before_text: "周五上午" }, { ...field, before_text: null }, { ...field, key: "title", before_text: "体检" }, { ...field, key: "notes", before_text: "旧备注" }]), now))
      .toBe("周五上午 · 体检");
    expect(itemBefore(todo, now)).toBeNull();
  });

  it("去掉没勾选的和撤销不了的，跳转卡没有条目", () => {
    const state: DraftState = {
      phase: "pending", excluded: ["a"],
      draft: { kind: "items", template: "list", draft_id: "d", items: [todo, special, change], settled_item_ids: ["c"] },
    };
    expect(pickedItems(state)).toEqual([special]);
    expect(pickedItems({ phase: "pending", excluded: [], draft: { kind: "link", draft_id: "n", url: "aiolist://stats", label: "统计" } })).toEqual([]);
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
