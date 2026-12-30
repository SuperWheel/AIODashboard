import { describe, expect, it } from "vitest";
import { demoDays, DEMO_TODAY } from "./demo/source";
import { byNearness, dateInYear, daysBetween, daysOn, nextOccurrence, viewDay } from "./schedule";
import type { SpecialDay } from "./types";

const day = (over: Partial<SpecialDay>): SpecialDay => ({
  id: "x", kind: "birthday", name: "x", date: "2000-01-01", repeat: "yearly",
  color: "#C08424", note: null, reminders: [], source: "aiolist", source_readonly: false, ...over,
});

describe("下一次是哪天", () => {
  it("今年还没到的取今年，过了的取明年", () => {
    expect(nextOccurrence(day({ date: "1974-12-31" }), DEMO_TODAY)).toBe("2026-12-31");
    expect(nextOccurrence(day({ date: "1972-02-07" }), DEMO_TODAY)).toBe("2027-02-07");
  });

  it("当天就是今天，不会跳到明年", () => {
    const view = viewDay(day({ date: "1974-12-31" }), "2026-12-31");
    expect(view).toMatchObject({ on: "2026-12-31", daysLeft: 0, phase: "today", years: 52 });
  });

  it("起始日期在以后的，下一次就是那天，算第 0 年", () => {
    const view = viewDay(day({ kind: "anniversary", date: "2028-05-20" }), DEMO_TODAY);
    expect(view).toMatchObject({ on: "2028-05-20", years: 0, phase: "upcoming" });
  });

  it("2 月 29 日在平年落到 2 月 28 日", () => {
    expect(dateInYear("2000-02-29", 2027)).toBe("2027-02-28");
    expect(dateInYear("2000-02-29", 2028)).toBe("2028-02-29");
    expect(dateInYear("2000-02-29", 2100)).toBe("2100-02-28");
    expect(nextOccurrence(day({ date: "2000-02-29" }), "2027-03-01")).toBe("2028-02-29");
  });

  it("不重复的倒数日过了就停在那天", () => {
    const past = viewDay(day({ kind: "countdown", repeat: "none", date: "2026-12-20" }), DEMO_TODAY);
    expect(past).toMatchObject({ on: "2026-12-20", daysLeft: -6, phase: "past", years: null });
  });

  it("每年重复的倒数日会接着数下一次", () => {
    const view = viewDay(day({ kind: "countdown", date: "2026-12-20" }), DEMO_TODAY);
    expect(view).toMatchObject({ on: "2027-12-20", phase: "upcoming" });
  });
});

it("示例的 8 个特殊日和画板上的天数一致", () => {
  const views = demoDays().map((d) => viewDay(d, DEMO_TODAY));
  expect(views.map((v) => v.daysLeft)).toEqual([1, 5, 79, 42, 43, 126, 203, 245]);
  expect(views.map((v) => v.years)).toEqual([3, 52, null, null, 55, 82, 2, null]);
});

it("跨夏令时和闰年按日历数天数", () => {
  expect(daysBetween("2023-12-27", DEMO_TODAY)).toBe(1095);
  expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
});

it("按远近排，过了的在最后、刚过的在前", () => {
  const make = (date: string) => viewDay(day({ id: date, kind: "countdown", repeat: "none", date }), DEMO_TODAY);
  const sorted = ["2026-12-01", "2027-03-01", "2026-12-25", "2026-12-26", "2026-12-28"].map(make).sort(byNearness);
  expect(sorted.map((v) => v.on)).toEqual(["2026-12-26", "2026-12-28", "2027-03-01", "2026-12-25", "2026-12-01"]);
});

describe("日历某一天上的特殊日", () => {
  const ids = (date: string) => daysOn(demoDays(), date, DEMO_TODAY).map((v) => v.day.id);

  it("每年重复的每年都有，开始之前的年份没有", () => {
    expect(ids("2026-12-27")).toEqual(["together"]);
    expect(ids("2030-12-27")).toEqual(["together"]);
    expect(ids("2022-12-27")).toEqual([]);
  });

  it("倒数日只在那一天", () => {
    expect(ids("2027-03-15")).toEqual(["defense"]);
    expect(ids("2028-03-15")).toEqual([]);
  });

  it("翻到过去的日期时，岁数按那一年算", () => {
    expect(daysOn(demoDays(), "2025-12-31", DEMO_TODAY)[0]).toMatchObject({ years: 51, phase: "past" });
  });
});
