import { describe, expect, it } from "vitest";
import { buildHeatmap, HEATMAP_WEEKS, heatLevel, heatmapRange } from "./heatmap";

const heat = (days: { day: string; done_count: number }[] = [], streak_days = 0) => ({ days, streak_days });

describe("完成热力图", () => {
  it("二十周从周一开始，到今天为止", () => {
    expect(HEATMAP_WEEKS).toBe(20);
    const range = heatmapRange("2022-06-19");
    expect(range).toEqual({ from: "2022-01-31", to: "2022-06-19" });
    const { cells } = buildHeatmap(heat(), range.to);
    expect(cells).toHaveLength(140);
    expect(cells[0].day).toBe(range.from);
    expect(cells[139]).toMatchObject({ day: range.to, isToday: true, isFuture: false });
    expect(cells.some((cell) => cell.isFuture)).toBe(false);
  });

  it("周一只点亮末列首格，忽略窗口外和未来的完成记录", () => {
    const today = "2026-12-28";
    expect(heatmapRange(today, 2)).toEqual({ from: "2026-12-21", to: today });
    const { cells, total } = buildHeatmap(heat([
      { day: "2026-12-20", done_count: 10 },
      { day: "2026-12-21", done_count: 3 },
      { day: "2026-12-27", done_count: 1 },
      { day: today, done_count: 7 },
      { day: "2026-12-29", done_count: 5 },
      { day: "2027-01-04", done_count: 9 },
    ]), today, 2);
    expect(cells).toHaveLength(14);
    expect(cells[0]).toMatchObject({ day: "2026-12-21", count: 3, level: 2 });
    expect(cells[1]).toMatchObject({ count: 0, level: 0, isFuture: false });
    expect(cells[6].day).toBe("2026-12-27");
    expect(cells[7]).toEqual({ day: today, count: 7, level: 4, isToday: true, isFuture: false });
    expect(cells[13].day).toBe("2027-01-03");
    for (const cell of cells.slice(8)) {
      expect(cell).toMatchObject({ isFuture: true, isToday: false, count: 0, level: 0 });
    }
    expect(total).toBe(11);
  });

  it("每周从周日开始时，周日是第一行", () => {
    const today = "2026-12-26";
    expect(heatmapRange(today, 2, 6)).toEqual({ from: "2026-12-13", to: today });
    const { cells } = buildHeatmap(heat([{ day: today, done_count: 1 }]), today, 2, 6);
    expect(cells[13]).toMatchObject({ day: today, count: 1, isToday: true });
    expect(heatmapRange("2026-12-27", 2, 6).from).toBe("2026-12-20");
  });

  it("周日是最后一行，窗口以外的不计入", () => {
    const counts = Array.from({ length: 8 }, (_, i) => ({
      day: `2026-12-${20 + i}`, done_count: 1,
    }));
    const { cells, total } = buildHeatmap(heat(counts), "2026-12-27", 1);
    expect(cells).toHaveLength(7);
    expect(cells[6]).toMatchObject({ day: "2026-12-27", isToday: true });
    expect(total).toBe(7);
  });

  it("连续天数用后端给的，不按逐日件数自己数", () => {
    // 每天都有一个日程结束，待办只连续做了 2 天
    const counts = Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${21 + i}`, done_count: 1 }));
    expect(buildHeatmap(heat(counts, 2), "2026-12-27", 1).streak).toBe(2);
    expect(buildHeatmap(heat([], 30), "2026-12-27", 1).streak).toBe(30);
  });

  it("逐个覆盖热度分界值", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 100].map(heatLevel)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });
});
