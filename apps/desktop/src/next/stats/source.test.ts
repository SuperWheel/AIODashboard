import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { periodsOf } from "./periods";
import { tauriStatsSource as source } from "./source";

vi.mock("@tauri-apps/api/core");

const call = vi.mocked(invoke);
const today = "2026-12-26";
const point = (key: string, done_count: number, is_future = false) =>
  ({ key, done_count, on_time_count: done_count, is_future });
const done = (id: string, completed_day: string, completed_time: string, band: string, tag_id: string | null, on_time = true) =>
  ({ id, title: id, completed_day, completed_time, band, tag_id, on_time });

const record = {
  from: "2026-12-21", to: "2026-12-27", today,
  done_count: 3, on_time_count: 2, open_count: 1, active_days: 2, current_streak: null, longest_streak: 2,
  series: [point("2026-12-25", 1), point(today, 2), point("2026-12-27", 0, true)],
  day_heatmap: [
    { day: "2026-12-25", done_count: 1, is_future: false }, { day: today, done_count: 2, is_future: false },
    { day: "2026-12-27", done_count: 0, is_future: true },
  ],
  tags: [
    { tag_id: "t1", name: "学习", color: "#4C97D8", done_count: 2 },
    { tag_id: null, name: "其他", color: "#B4BAC5", done_count: 1 },
  ],
  open_items: [{
    id: "o", title: "报销", overdue_days: 4,
    effective: { start: null, end: { day: "2026-12-22", time: "15:00" }, all_day: false },
  }],
  words: [{ word: "晨跑", count: 2 }],
};
const items = [
  done("c", today, "21:10", "evening", "t1"), done("b", today, "09:30", "morning", null),
  done("a", "2026-12-25", "08:00", "early", "t1", false),
];

describe("统计来源", () => {
  beforeEach(() => {
    call.mockReset();
    call.mockImplementation(async (name) => (name === "stats_report" ? record : items));
  });

  it.each([
    ["最近一周", 0, { scope: "week", rolling: true }],
    ["本周", 0, { scope: "week", anchor: "2026-12-21", weekStart: "monday" }],
    ["本周", 6, { scope: "week", anchor: "2026-12-20", weekStart: "sunday" }],
  ] as const)("%s（每周从 %i 开始）", async (label, weekStart, args) => {
    await source.report(periodsOf("week", today, weekStart).find((p) => p.label === label)!);
    expect(call.mock.calls[0]).toStrictEqual(["stats_report", args]);
    // 明细只取到今天
    expect(call.mock.calls[1]).toStrictEqual(["stats_completed", { from: "2026-12-21", to: today }]);
  });

  it("周：去掉还没到的日子，按时段归格子，标签带上最近完成的", async () => {
    const report = await source.report(periodsOf("week", today)[1]);
    expect(report.days.map((d) => d.day)).toEqual(["2026-12-25", today]);
    expect(report.bands.map((b) => [b.day, b.band, b.items.length])).toEqual([
      [today, "evening", 1], [today, "morning", 1], ["2026-12-25", "early", 1],
    ]);
    expect(report.tags.map((t) => [t.tag, t.recent.map((i) => i.id)])).toEqual([["学习", ["c", "a"]], [null, ["b"]]]);
    expect(report.pending).toEqual([{ id: "o", title: "报销", late_days: 4, day: "2026-12-22", time: "15:00" }]);
    expect(report).toMatchObject({ current_streak: 0, words: [{ text: "晨跑", count: 2 }], months: [] });
  });

  it("年：逐月取序列，逐日取热力图，按时件数从明细里数", async () => {
    call.mockImplementation(async (name) =>
      name === "stats_report" ? { ...record, series: [point("2026-12", 3)] } : items);
    const report = await source.report(periodsOf("year", today)[1]);
    expect(report.months).toEqual([{ month: "2026-12", done_count: 3, on_time_count: 3 }]);
    expect(report.days).toEqual([
      { day: "2026-12-25", done_count: 1, on_time_count: 0 }, { day: today, done_count: 2, on_time_count: 2 },
    ]);
    expect(report.bands).toEqual([]);
  });
});
