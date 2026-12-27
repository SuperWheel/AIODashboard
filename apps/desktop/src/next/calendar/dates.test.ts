import { describe, expect, it } from "vitest";
import { addMonths, dayTitle, daysBetween, distanceLabel, monthGrid, monthTitle, pageCursor } from "./dates";

describe("月历的日期", () => {
  it("跨年加减月份", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2026-06", -18)).toBe("2024-12");
  });

  it.each([
    ["2026-12", 35, "2026-11-30", "2027-01-03"],
    ["2027-02", 28, "2027-02-01", "2027-02-28"],
    ["2027-05", 42, "2027-04-26", "2027-06-06"],
    ["2024-02", 35, "2024-01-29", "2024-03-03"],
  ])("%s 的格子补齐整周", (month, count, first, last) => {
    const days = monthGrid(month);
    expect([days.length, days[0], days[days.length - 1]]).toEqual([count, first, last]);
  });

  it("标题与距离", () => {
    expect(monthTitle("2026-12")).toBe("2026/12");
    expect(dayTitle("2026-12-27")).toBe("12月27日 周日");
    expect(daysBetween("2026-12-26", "2027-01-01")).toBe(6);
    expect(["2026-12-26", "2026-12-27", "2026-12-31", "2026-12-23"].map((d) =>
      distanceLabel("2026-12-26", d))).toEqual(["今天", "明天", "5 天后", "3 天前"]);
  });
});

describe("左右滑", () => {
  const today = "2026-12-26";
  it("单周换周，跨月时月份跟着走", () => {
    expect(pageCursor({ month: "2026-12", selected: "2026-12-27" }, true, 1, today))
      .toEqual({ month: "2027-01", selected: "2027-01-03" });
  });
  it("换月选 1 号，回到本月选今天", () => {
    const next = pageCursor({ month: "2026-12", selected: "2026-12-27" }, false, 1, today);
    expect(next).toEqual({ month: "2027-01", selected: "2027-01-01" });
    expect(pageCursor(next, false, -1, today)).toEqual({ month: "2026-12", selected: today });
  });
});
