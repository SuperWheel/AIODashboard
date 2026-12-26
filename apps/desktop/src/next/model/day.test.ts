import { describe, expect, it } from "vitest";
import {
  addDays,
  formatCreatedDay,
  formatDateLine,
  formatShortDay,
  localDay,
  localTime,
  monthOf,
  monthsBetween,
  msToNextMinute,
  weekdayIndex,
} from "./day";

describe("本地时钟", () => {
  it("以本地午夜为换日边界", () => {
    const before = new Date(2026, 11, 31, 23, 59, 59, 999);
    const after = new Date(before.getTime() + 1);
    expect([localDay(before), localTime(before)]).toEqual(["2026-12-31", "23:59"]);
    expect([localDay(after), localTime(after)]).toEqual(["2027-01-01", "00:00"]);
    expect(msToNextMinute(before)).toBe(1);
    expect(msToNextMinute(after)).toBe(60_000);
  });

  it("整分对齐保留毫秒精度", () => {
    const now = new Date(2026, 11, 26, 9, 3, 12, 345);
    expect(localTime(now)).toBe("09:03");
    expect(msToNextMinute(now)).toBe(47_655);
    expect(formatDateLine(now)).toBe("12月26日 · 星期六");
  });

  it("创建时刻按本地日期显示", () => {
    const midnight = new Date(2026, 11, 24);
    expect(formatCreatedDay(midnight.toISOString())).toBe("12月24日");
    expect(formatCreatedDay(new Date(midnight.getTime() - 1).toISOString())).toBe("12月23日");
    expect(formatCreatedDay("2026-12-24T01:30:00+08:00")).toBe(
      formatShortDay(localDay(new Date("2026-12-23T17:30:00Z"))),
    );
  });

  it.each(["", "bad", "2026-12-24", "2026-02-29T12:00:00Z", "2026-12-24T24:00:00Z"])(
    "无效创建时刻 %s 不显示日期",
    (value) => expect(formatCreatedDay(value)).toBe(""),
  );
});

describe("逻辑日", () => {
  it.each([
    ["2026-12-31", 1, "2027-01-01"],
    ["2027-01-01", -1, "2026-12-31"],
    ["2024-02-28", 1, "2024-02-29"],
    ["2024-03-01", -1, "2024-02-29"],
    ["2025-02-28", 1, "2025-03-01"],
    ["2026-03-07", 2, "2026-03-09"],
    ["2026-11-01", 1, "2026-11-02"],
  ] as const)("从 %s 偏移 %i 天", (day, n, expected) => {
    expect(addDays(day, n)).toBe(expected);
  });

  it("周一开始，周日结束", () => {
    expect(weekdayIndex("2026-12-21")).toBe(0);
    expect(weekdayIndex("2026-12-27")).toBe(6);
    expect(formatDateLine(new Date(2026, 11, 27))).toBe("12月27日 · 星期日");
    expect(formatShortDay("2024-02-09")).toBe("2月9日");
  });

  it("月份闭区间包含跨年两端", () => {
    expect(monthOf("2027-01-09")).toBe("2027-01");
    expect(monthsBetween("2026-11-30", "2027-02-01")).toEqual([
      "2026-11", "2026-12", "2027-01", "2027-02",
    ]);
    expect(monthsBetween("2024-02-01", "2024-02-29")).toEqual(["2024-02"]);
  });
});
