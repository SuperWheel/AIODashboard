import { describe, expect, it } from "vitest";
import type { DayPeriod, Schedule, TodoView } from "../api/types";
import {
  effectiveSchedule,
  firstDay,
  hasDay,
  lastDay,
  NO_SCHEDULE,
  scheduleText,
  sortKey,
  timeText,
} from "./schedule";

const today = "2026-12-26";
const start = (day: string | null, time: string | null = null, period: DayPeriod | null = null) =>
  ({ start: { day, time, period }, end: null, all_day: false }) satisfies Schedule;
const end = (day: string, time: string | null = null): Schedule =>
  ({ start: null, end: { day, time }, all_day: false });
const both = (a: [string, string | null], b: [string, string | null], all_day = false): Schedule => ({
  start: { day: a[0], time: a[1], period: null }, end: { day: b[0], time: b[1] }, all_day,
});

describe("时间写法", () => {
  it.each([
    [start(today, "20:00:30"), "20:00"],
    [start(today, null, "evening"), "晚上"],
    [end(today, "15:00"), "15:00 前"],
    [both([today, "15:00"], [today, "16:00"]), "15:00–16:00"],
    [start(today), ""],
    [{ ...start(today), all_day: true }, "全天"],
    [start(today, "24:00"), ""],
    [start(today, "9:03"), ""],
    [NO_SCHEDULE, ""],
  ] as [Schedule, string][])("%j → %s", (schedule, expected) => {
    expect(timeText(schedule)).toBe(expected);
  });

  it("日期写在时间前面，今天的卡片里省掉「今天」", () => {
    expect(scheduleText(start(today, "20:00"), today)).toBe("今天 20:00");
    expect(scheduleText(start(today, "20:00"), today, { hideDay: today })).toBe("20:00");
    expect(scheduleText(start(today), today, { hideDay: today })).toBe("");
    expect(scheduleText(end("2026-12-27", "15:00"), today, { hideDay: today })).toBe("明天 15:00 前");
    expect(scheduleText(end("2026-12-27", "15:00"), today, { hideDay: "2026-12-27" })).toBe("15:00 前");
    expect(scheduleText(start("2027-01-01", null, "morning"), today)).toBe("1月1日 周五 上午");
    expect(scheduleText(start("2026-12-24"), today)).toBe("12月24日");
    expect(scheduleText(NO_SCHEDULE, today)).toBe("");
  });

  it("只有截止日期时写明是截止", () => {
    expect(scheduleText(end("2026-12-27"), today)).toBe("明天截止");
    expect(scheduleText(end(today), today, { hideDay: today })).toBe("今天截止");
  });

  it("跨天的两头都写日期", () => {
    expect(scheduleText(both([today, "22:00"], ["2026-12-27", "01:00"]), today))
      .toBe("今天 22:00 – 明天 01:00");
    expect(scheduleText(both(["2026-12-27", null], ["2026-12-29", null], true), today))
      .toBe("明天 – 12月29日 周二");
  });
});

describe("属于哪几天", () => {
  it("取第一个和最后一个有值的日期", () => {
    const trip = both(["2026-12-25", null], ["2026-12-28", null], true);
    expect([firstDay(trip), lastDay(trip)]).toEqual(["2026-12-25", "2026-12-28"]);
    expect([firstDay(end(today)), lastDay(start(today))]).toEqual([today, today]);
    expect(["2026-12-24", "2026-12-25", today, "2026-12-28", "2026-12-29"].map((d) => hasDay(trip, d)))
      .toEqual([false, true, true, true, false]);
    expect(hasDay(NO_SCHEDULE, today)).toBe(false);
  });
});

describe("协议 8 的旧字段", () => {
  const view = (fields: Partial<TodoView>) => fields as TodoView;
  it("按 012 的对照表换算", () => {
    expect(effectiveSchedule(view({ planned_day: today }))).toEqual(start(today));
    expect(effectiveSchedule(view({ planned_day: today, time: { kind: "at", value: "20:00" } })))
      .toEqual(start(today, "20:00"));
    expect(effectiveSchedule(view({ planned_day: today, time: { kind: "period", value: "evening" } })))
      .toEqual(start(today, null, "evening"));
    expect(effectiveSchedule(view({ planned_day: today, time: { kind: "before", value: "15:00" } })))
      .toEqual(end(today, "15:00"));
  });
  it("有 effective 时以它为准", () => {
    expect(effectiveSchedule(view({ planned_day: today, effective: NO_SCHEDULE }))).toBe(NO_SCHEDULE);
  });
});

it("先后：开始时刻、时段取结束、只有截止取截止、没有时间的排最后", () => {
  const items = [
    NO_SCHEDULE, start(today), start(today, null, "morning"), start(today, "20:00"),
    end(today, "15:00"), start("2026-12-25", "23:00"), both([today, "11:00"], [today, "23:00"]),
  ];
  expect(items.map(sortKey).sort()).toEqual([5, 6, 2, 4, 3, 1, 0].map((i) => sortKey(items[i])));
});

it("同一时刻，到点开始的排在到点截止的前面", () => {
  const items = [end(today, "15:00"), both([today, "15:00"], [today, "16:00"]), start(today, "15:01")];
  expect([...items].sort((a, b) => sortKey(a).localeCompare(sortKey(b)))).toEqual([items[1], items[0], items[2]]);
});
