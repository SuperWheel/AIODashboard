import { describe, expect, it } from "vitest";
import { addMonths, calendarPages, dayTitle, monthGrid, monthTitle, pageCursor } from "./dates";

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

  it("标题", () => {
    expect(monthTitle("2026-12")).toBe("2026/12");
    expect(dayTitle("2026-12-27")).toBe("12月27日 周日");
  });

  it("每周从周日开始时整体错一列", () => {
    const days = monthGrid("2026-12", 6);
    expect([days.length, days[0], days[days.length - 1]]).toEqual([35, "2026-11-29", "2027-01-02"]);
  });
});

describe("左右滑", () => {
  const today = "2026-12-26";
  it("单周换周，跨月时月份跟着走", () => {
    expect(pageCursor({ month: "2026-12", selected: "2026-12-27" }, true, 1, today))
      .toEqual({ month: "2027-01", selected: "2027-01-03" });
  });
  it("跨年时周日开头的三页按周首日取键，周内选中邻月仍是同一页", () => {
    const cursor = { month: "2026-12", selected: "2026-12-27" };
    const { prev, current, next, from, to } = calendarPages(cursor, true, today, 6);
    expect([from, to]).toEqual(["2026-11-01", "2027-02-06"]);
    expect([prev, current, next].map(page => [page.weekKey, page.weekIndex])).toEqual([
      ["2026-12-20", 3], ["2026-12-27", 4], ["2027-01-03", 1],
    ]);
    expect(calendarPages({ month: "2027-01", selected: "2027-01-02" }, true, today, 6).current)
      .toMatchObject({ weekKey: current.weekKey, weekIndex: 0 });
    expect(calendarPages(cursor, true, today, 0).current).toMatchObject({ weekKey: "2026-12-21", weekIndex: 3 });
  });
  it("展开后选择邻月的日期，收起时取当前月历里的实际行号", () => {
    expect(calendarPages({ month: "2026-12", selected: "2027-01-02" }, true, today, 6).current)
      .toMatchObject({ weekKey: "2026-12-27", weekIndex: 4 });
  });
  it("四行月历向前翻，新的三页和查询范围同时移动", () => {
    const page = calendarPages({ month: "2027-02", selected: "2027-02-28" }, false, today, 0);
    expect(page.current.days).toHaveLength(28);
    const prior = calendarPages(page.prev.cursor, false, today, 0);
    expect(prior.current).toEqual(page.prev);
    expect(prior.next.days).toEqual(page.current.days);
    expect(prior.prev.cursor.selected).toBe(today);
    expect([prior.from, prior.to]).toEqual(["2026-11-30", "2027-02-28"]);
  });
  it("换月选 1 号，回到本月选今天", () => {
    const next = pageCursor({ month: "2026-12", selected: "2026-12-27" }, false, 1, today);
    expect(next).toEqual({ month: "2027-01", selected: "2027-01-01" });
    expect(pageCursor(next, false, -1, today)).toEqual({ month: "2026-12", selected: today });
  });
});
