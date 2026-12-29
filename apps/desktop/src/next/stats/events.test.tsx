import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { dailyPoints, monthlyPoints, onTimePoints } from "./describe";
import { periodsOf } from "./periods";
import { DoneRows } from "./Popover";
import { MonthReport, WeekReport } from "./reports";
import type { DayStat, MonthStat, StatsReport } from "./types";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const today = "2026-12-26";
const noop = () => {};
const texts = (html: string) => html.replace(/<[^>]+>/g, "\n").split("\n").map((s) => s.trim()).filter(Boolean).join(" ");

/** 一条按时、一条顺延、一条已结束的日程（spec ADDED-12 的验收） */
const day: DayStat = { day: today, done_count: 3, on_time_count: 1, late_count: 1, event_count: 1 };
const month: MonthStat = { month: "2026-12", done_count: 3, on_time_count: 1, late_count: 1, event_count: 1, on_time_rate: 50 };
const report: StatsReport = {
  done_count: 3, on_time_count: 1, late_count: 1, event_count: 1, on_time_rate: 50, open_count: 2,
  active_days: 1, current_streak: 1, longest_streak: 1, days: [day], months: [], bands: [], words: [], tags: [], pending: [],
};
const onlyEvents: Partial<StatsReport> = {
  done_count: 4, on_time_count: 0, late_count: 0, event_count: 4, on_time_rate: null, open_count: 0,
};
const week = periodsOf("week", today)[1];
const thisMonth = periodsOf("month", today)[1];
const props = { today, weekStart: 0 as const, loadDay: async () => [], selection: null, onSelect: noop };
const weekText = (fields: Partial<StatsReport> = {}) =>
  texts(renderToStaticMarkup(<WeekReport {...props} period={week} report={{ ...report, ...fields }} />));
const monthText = (fields: Partial<StatsReport> = {}) =>
  texts(renderToStaticMarkup(<MonthReport {...props} period={thisMonth} report={{ ...report, ...fields }} />));

describe("K4.6 统计页", () => {
  it("按时率用后端给的，不拿完成数当分母", () => {
    expect(weekText()).toMatch(/完成 3 件 按时 50 % 剩余 2 件/);
    expect(monthText()).toMatch(/完成 3 件 按时 50 %/);
  });

  it("只有日程时没有按时率，写成没有数据，不是 0% 或 100%", () => {
    expect(weekText(onlyEvents)).toMatch(/完成 4 件 按时 – 剩余 0 件/);
    expect(monthText(onlyEvents)).toMatch(/完成 4 件 按时 – 连续/);
    const year = periodsOf("year", today)[1];
    const [point] = onTimePoints(year, [{ ...month, ...onlyEvents, on_time_rate: null }], today).slice(-1);
    expect(point.value).toBeNull();
  });

  it("完成情况里顺延的件数不含日程，三项加起来就是「计划」", () => {
    expect(monthText()).toMatch(/完成情况 计划 4 件 按时完成 1 件 顺延完成 1 件 未完成 2 件/);
  });

  it("小窗：按时、顺延、日程分开写", () => {
    const point = (stat: DayStat) => dailyPoints(week, [stat], today).find((p) => p.key === today)!;
    expect(point(day)).toMatchObject({ value: 3, valueText: "3 件", detail: "按时 1 件 · 顺延 1 件 · 日程 1 件" });
    expect(point({ ...day, done_count: 2, event_count: 0 }).detail).toBe("按时 1 件 · 顺延 1 件");
    expect(point({ day: today, done_count: 1, on_time_count: 0, late_count: 0, event_count: 1 }).detail).toBe("日程 1 件");
    expect(point({ day: today, done_count: 0, on_time_count: 0, late_count: 0, event_count: 0 }).detail).toBe("");
    const year = periodsOf("year", today)[1];
    expect(monthlyPoints(year, [month], today)[11].detail).toBe("按时 1 件 · 顺延 1 件 · 日程 1 件");
    expect(onTimePoints(year, [month], today)[11]).toMatchObject({ value: 50, valueText: "50%", detail: "按时 1 件 · 顺延 1 件" });
  });

  it("完成列表：日程写「几点结束」，全天的写「全天」，待办照旧只写钟点", () => {
    const item = { id: "a", title: "会", completed_day: today, completed_time: "16:00" };
    const row = (fields: object) => texts(renderToStaticMarkup(<DoneRows items={[{ ...item, ...fields }]} />));
    expect(row({ kind: "event" })).toBe("会 16:00 结束");
    expect(row({ kind: "event", completed_time: "" })).toBe("会 全天");
    expect(row({ kind: "todo" })).toBe("会 16:00");
    expect(row({})).toBe("会 16:00");
  });
});
