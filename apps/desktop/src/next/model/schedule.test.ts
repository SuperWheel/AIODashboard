import { describe, expect, it } from "vitest";
import type { Schedule } from "../api/types";
import {
  dueAt,
  firstDay,
  hasDay,
  lastDay,
  NO_SCHEDULE,
  scheduleText,
  sortKey,
  timeText,
} from "./schedule";

const today = "2026-12-26";
const both = (a: [string, string | null], b: [string, string | null], all_day = false): Schedule => ({
  start: { day: a[0], time: a[1] }, end: { day: b[0], time: b[1] }, all_day,
});
const wholeDay = (from: string, to = from) => both([from, null], [to, null], true);

describe("时间写法", () => {
  it.each([
    [dueAt(today, "20:00:30"), "20:00"],
    [dueAt(today, "15:00"), "15:00"],
    [both([today, "15:00"], [today, "16:00"]), "15:00–16:00"],
    [dueAt(today), ""],
    [wholeDay(today), "全天"],
    [dueAt(today, "24:00"), ""],
    [dueAt(today, "9:03"), ""],
    [NO_SCHEDULE, ""],
  ] as [Schedule, string][])("%j → %s", (schedule, expected) => {
    expect(timeText(schedule)).toBe(expected);
  });

  it("日期写在时间前面，今天的卡片里省掉「今天」", () => {
    expect(scheduleText(dueAt(today, "20:00"), today)).toBe("今天 20:00");
    expect(scheduleText(dueAt(today, "20:00"), today, { hideDay: today })).toBe("20:00");
    expect(scheduleText(dueAt(today), today, { hideDay: today })).toBe("");
    expect(scheduleText(dueAt("2026-12-24"), today)).toBe("12月24日");
    expect(scheduleText(dueAt("2027-01-01"), today)).toBe("1月1日 周五");
    expect(scheduleText(NO_SCHEDULE, today)).toBe("");
  });

  it("待办只写到期的钟点，不写「前」「截止」", () => {
    expect(scheduleText(dueAt("2026-12-27", "15:00"), today, { hideDay: today })).toBe("明天 15:00");
    expect(scheduleText(dueAt("2026-12-27", "15:00"), today, { hideDay: "2026-12-27" })).toBe("15:00");
    expect(scheduleText(dueAt("2026-12-30", "15:00"), today)).toBe("12月30日 周三 15:00");
    expect(scheduleText(dueAt("2026-12-27"), today)).toBe("明天");
  });

  it("日程写起止，跨天的两头都写日期，跨天的全天只写日期", () => {
    expect(scheduleText(both(["2026-12-27", "15:00"], ["2026-12-27", "16:00"]), today)).toBe("明天 15:00–16:00");
    expect(scheduleText(wholeDay(today), today, { hideDay: today })).toBe("全天");
    expect(scheduleText(both([today, "22:00"], ["2026-12-27", "01:00"]), today))
      .toBe("今天 22:00 – 明天 01:00");
    expect(scheduleText(wholeDay("2026-12-28", "2026-12-30"), today)).toBe("12月28日–30日");
    expect(scheduleText(wholeDay("2026-12-30", "2027-01-02"), today)).toBe("12月30日–1月2日");
  });
});

describe("属于哪几天", () => {
  it("待办是到期那天，日程是开始到结束的每一天", () => {
    const trip = wholeDay("2026-12-25", "2026-12-28");
    expect([firstDay(trip), lastDay(trip)]).toEqual(["2026-12-25", "2026-12-28"]);
    expect([firstDay(dueAt(today)), lastDay(dueAt(today))]).toEqual([today, today]);
    expect(["2026-12-24", "2026-12-25", today, "2026-12-28", "2026-12-29"].map((d) => hasDay(trip, d)))
      .toEqual([false, true, true, true, false]);
    expect(hasDay(NO_SCHEDULE, today)).toBe(false);
  });
});

it("先后：先按日期；同一天全天的日程最前，再是日程按开始，待办按到期，没有钟点的、没有日期的最后", () => {
  const order = [
    dueAt("2026-12-25", "23:00"), wholeDay(today), both([today, "11:00"], [today, "23:00"]),
    both([today, "20:30"], [today, "21:00"]), dueAt(today, "09:00"), dueAt(today, "20:00"), dueAt(today), NO_SCHEDULE,
  ];
  const keys = order.map((schedule) => sortKey(schedule));
  expect([...keys].reverse().sort()).toEqual(keys);
});

it("跨天的日程第一天按开始钟点，其余几天按全天", () => {
  const night = both(["2026-12-25", "22:00"], [today, "02:00"]);
  const early = both(["2026-12-25", "08:00"], ["2026-12-25", "09:00"]);
  expect(sortKey(early, "2026-12-25") < sortKey(night, "2026-12-25")).toBe(true);
  expect(sortKey(night, today)).toBe(sortKey(wholeDay(today), today));
});
