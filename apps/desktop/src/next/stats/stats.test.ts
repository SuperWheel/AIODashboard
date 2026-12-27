import { describe, expect, it } from "vitest";
import { heatLevel } from "../model/heatmap";
import { areaPath, countTicks, percentTicks, scaleY, slotX, smoothPath } from "./chart";
import {
  dailyAverage,
  dailyPoints,
  monthlyPoints,
  onTimePoints,
  onTimeTrend,
  pendingLabel,
  percent,
  recentDay,
  wordCloudTitle,
  yearRecords,
} from "./describe";
import {
  busiestBand,
  calendarCells,
  monthBlocks,
  nearestCell,
  relativeLevel,
  weekdayAverages,
} from "./heat";
import { isCurrentPeriod, monthEnd, periodsOf, shiftMonth, weekdayOrder } from "./periods";
import { sliceOffset, slicePath } from "../motion/stats";
import { PIE, buildSlices, legendSlices, percentShares, sortTags } from "./pie";
import { placeNear } from "../motion/overlay";
import { placePopover } from "./placement";
import { SAMPLE_TODAY, sampleStatsSource } from "./sample";
import type { StatsScope, TagStat } from "./types";
import { CLOUD_HEIGHT, CLOUD_WIDTH, layoutWords, overlaps, wordBox, wordSize } from "./cloud";

const today = SAMPLE_TODAY;
const tag = (name: string | null, done_count: number): TagStat => ({ tag: name, done_count, recent: [] });
const report = (scope: StatsScope, label: string) =>
  sampleStatsSource.report(periodsOf(scope, today).find((p) => p.label === label)!);

describe("时间段", () => {
  it("三种范围的名称和画板一致", () => {
    const labels = (scope: StatsScope) => periodsOf(scope, today).map((p) => p.label);
    expect(labels("week")).toEqual(["最近一周", "本周", "上周", "12/7–13", "11/30–12/6"]);
    expect(labels("month")).toEqual(["最近一月", "本月", "上月", "10月", "9月", "8月"]);
    expect(labels("year")).toEqual(["最近一年", "今年", "去年", "2024年", "2023年"]);
  });

  it("本周从每周第一天算起", () => {
    expect(periodsOf("week", today)[1]).toMatchObject({ from: "2026-12-21", to: "2026-12-27" });
    expect(periodsOf("week", today, 6)[1]).toMatchObject({ from: "2026-12-20", to: "2026-12-26" });
    expect(periodsOf("week", "2026-12-27", 6)[1].from).toBe("2026-12-27");
    expect(weekdayOrder(6)).toEqual([6, 0, 1, 2, 3, 4, 5]);
  });

  it("跨年的月份带上年份，滚动窗口包含今天", () => {
    const list = periodsOf("month", "2026-02-10");
    expect(list.map((p) => p.label)).toEqual([
      "最近一月", "本月", "上月", "2025年12月", "2025年11月", "2025年10月",
    ]);
    expect(list[0]).toMatchObject({ from: "2026-01-12", to: "2026-02-10" });
    expect(periodsOf("year", "2026-02-10")[0]).toMatchObject({ from: "2025-03-01" });
  });

  it("月份加减和月末", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(monthEnd("2028-02")).toBe("2028-02-29");
  });

  it("滚动窗口不算当前这一段", () => {
    const [rolling, current, last] = periodsOf("month", today);
    expect([rolling, current, last].map((p) => isCurrentPeriod(p, today))).toEqual([
      false, true, false,
    ]);
  });
});

describe("折线", () => {
  it("刻度分三段，最上面不低于最大值", () => {
    expect(countTicks(6)).toEqual([0, 2, 4, 6]);
    expect(countTicks(81)).toEqual([0, 30, 60, 90]);
    expect(countTicks(0)).toEqual([0, 1, 2, 3]);
    expect(countTicks(1000)).toEqual([0, 400, 800, 1200]);
    expect(percentTicks(68)).toEqual([60, 80, 100]);
    expect(percentTicks(40)).toEqual([0, 50, 100]);
  });

  it("周的曲线和画板的路径一致", () => {
    const ticks = countTicks(6);
    const points = [5, 3, 4, 6, 2, 4].map((v, i) => ({
      x: slotX(i, 7, 36, 292),
      y: scaleY(v, ticks, 18, 128),
    }));
    const path = smoothPath(points);
    expect(path.startsWith("M36.0 36.3 C50.2 48.6 64.4 73.0 78.7 73.0 C92.9 73.0")).toBe(true);
    expect(path.endsWith("249.3 54.7")).toBe(true);
    expect(areaPath(points, 128).endsWith("L249.3 128.0 L36.0 128.0 Z")).toBe(true);
  });

  it("曲线不会冲出相邻两点的范围", () => {
    const points = [0, 100, 101, 0].map((y, i) => ({ x: i * 10, y }));
    const ys = [...smoothPath(points).matchAll(/[\d.-]+ ([\d.-]+)/g)].map((m) => Number(m[1]));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...ys)).toBeLessThanOrEqual(101);
  });

  it("没有点、只有一个点", () => {
    expect(smoothPath([])).toBe("");
    expect(smoothPath([{ x: 1, y: 2 }])).toBe("M1.0 2.0");
    expect(areaPath([{ x: 1, y: 2 }], 9)).toBe("");
    expect(slotX(0, 1, 0, 10)).toBe(5);
  });

  it("还没到的日子没有值，今天写「今天」", async () => {
    const period = periodsOf("week", today)[1];
    const points = dailyPoints(period, (await report("week", "本周")).days, today);
    expect(points.map((p) => p.tick)).toEqual(["一", "二", "三", "四", "五", "今天", "日"]);
    expect(points.map((p) => p.value)).toEqual([5, 3, 4, 6, 2, 4, null]);
    expect(points[3]).toMatchObject({
      title: "周四 · 12/24", valueText: "6 件", detail: "按时 5 件 · 顺延 1 件",
    });
  });

  it("月的横轴每五天一个，今天一定写，挨着的让位", async () => {
    const ticks = (day: string) =>
      dailyPoints(periodsOf("month", day)[1], [], day).flatMap((p) => p.tick ?? []);
    expect(ticks("2026-12-26")).toEqual(["1", "6", "11", "16", "21", "26", "31"]);
    expect(ticks("2026-12-28")).toEqual(["1", "6", "11", "16", "21", "28", "31"]);
    const rolling = dailyPoints(periodsOf("month", today)[0], [], today);
    expect(rolling.flatMap((p) => p.tick ?? [])).toEqual([
      "12/1", "12/6", "12/11", "12/16", "12/21", "12/26",
    ]);
  });
});

describe("扇形", () => {
  it("取整后正好 100，和画板的占比一致", () => {
    expect(percentShares([9, 5, 4, 3, 1, 2])).toEqual([38, 21, 17, 12, 4, 8]);
    expect(percentShares([30, 18, 12, 10, 3, 1, 6])).toEqual([38, 23, 15, 12, 4, 1, 7]);
    expect(percentShares([290, 196, 112, 98, 22, 10, 55])).toEqual([37, 25, 14, 13, 3, 1, 7]);
    expect(percentShares([0, 0])).toEqual([0, 0]);
  });

  it("「其他」永远最后，件数为 0 的不画", () => {
    const sorted = sortTags([tag(null, 9), tag("甲", 1), tag("乙", 3), tag("丙", 0)]);
    expect(sorted.map((t) => t.tag)).toEqual(["乙", "甲", null]);
  });

  it("角度、位移和小窗位置照画板", () => {
    const [study] = buildSlices([
      tag("学习", 9), tag("工作", 5), tag("健康", 4), tag("生活", 3), tag("阅读", 1), tag(null, 2),
    ]);
    const scale = 132 / PIE.size;
    const { startAngle, endAngle } = study;
    expect([startAngle, endAngle]).toEqual([0, 135]);
    expect([PIE.center * scale, PIE.radius * scale, PIE.gap * scale]).toEqual([66, 63, 2]);
    const end = sliceOffset(endAngle, endAngle, PIE.radius);
    expect((PIE.center + end.x) * scale).toBeCloseTo(110.55, 2);
    expect((PIE.center + end.y) * scale).toBeCloseTo(110.55, 2);
    const lift = sliceOffset(startAngle, endAngle);
    expect(lift.x * scale).toBeCloseTo(3.7, 2);
    expect(lift.y * scale).toBeCloseTo(-1.53, 2);
    expect(study.anchor.x).toBeCloseTo(112.2, 1);
    expect(study.color).toBe("#4C97D8");
  });

  it("只有一个标签时是整圆，超过半圆用大弧", () => {
    const path = ({ startAngle, endAngle }: ReturnType<typeof buildSlices>[number]) =>
      slicePath(startAngle, endAngle, PIE.radius, PIE.center, PIE.center);
    expect(path(buildSlices([tag("学习", 4)])[0])).not.toContain("L");
    expect(path(buildSlices([tag("学习", 3), tag("工作", 1)])[0])).toContain(" 0 1 1 ");
  });

  it("说明只列五项，「其他」也算一项", () => {
    const slices = buildSlices("甲乙丙丁戊己".split("").map((n, i) => tag(n, 9 - i)));
    expect(legendSlices(slices)).toHaveLength(5);
    const withOther = buildSlices([..."甲乙丙丁戊己"].map((n, i) => tag(n, 9 - i)).concat(tag(null, 1)));
    expect(legendSlices(withOther).map((s) => s.label)).toEqual(["甲", "乙", "丙", "丁", "其他"]);
  });
});

describe("热力图", () => {
  it("按最大值分四档", () => {
    expect([0, 1, 2].map((n) => relativeLevel(n, 2))).toEqual([0, 2, 4]);
    expect([1, 2, 3, 4, 8].map((n) => relativeLevel(n, 8))).toEqual([1, 1, 2, 2, 4]);
    expect(relativeLevel(0, 0)).toBe(0);
  });

  it("月历前面补空位", () => {
    expect(calendarCells("2026-12-01", "2026-12-31", 0).indexOf("2026-12-01")).toBe(1);
    expect(calendarCells("2026-12-01", "2026-12-31", 6).indexOf("2026-12-01")).toBe(2);
    const blocks = monthBlocks("2026-01-01", 0);
    expect(blocks).toHaveLength(12);
    expect(blocks[1].cells.filter(Boolean)).toHaveLength(28);
  });

  it("小月历按坐标找最近的一天，空位不算", () => {
    const cells = calendarCells("2026-12-01", "2026-12-31", 0);
    // 宽 68、间距 2，每格 8
    expect(cells[nearestCell(cells, 14, 4, 68, 2)]).toBe("2026-12-01");
    expect(cells[nearestCell(cells, 0, 0, 68, 2)]).toBe("2026-12-01");
    expect(cells[nearestCell(cells, 34, 14, 68, 2)]).toBe("2026-12-10");
    expect(nearestCell([null], 0, 0, 68, 2)).toBe(-1);
  });

  it("时段和星期的小结", async () => {
    expect(busiestBand((await report("week", "本周")).bands)).toEqual({ label: "上午", count: 8 });
    expect(busiestBand([])).toBeNull();
    const averages = weekdayAverages((await report("month", "本月")).days);
    expect(averages.map((n) => n.toFixed(1))).toEqual(["5.3", "3.0", "3.0", "4.0", "3.3", "2.0", "1.0"]);
  });
});

describe("词云", () => {
  const words = [..."甲乙丙丁戊己庚辛"].map((c, i) => ({ text: `${c}事情`, count: 20 - i * 2 }));

  it("同样的输入每次结果一样，和传入顺序无关", () => {
    expect(layoutWords(words)).toEqual(layoutWords([...words].reverse()));
  });

  it("词和词不重叠，次数最多的词最大且完整露出", () => {
    const placed = layoutWords(words);
    const boxes = placed.map(wordBox);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
    expect(placed[0]).toMatchObject({ text: "甲事情", rotate: 0 });
    expect(Math.max(...placed.map((w) => w.size))).toBe(placed[0].size);
    expect(boxes[0].x - boxes[0].halfW).toBeGreaterThanOrEqual(0);
    for (const { x, y } of placed) {
      expect(x >= 0 && x <= CLOUD_WIDTH && y >= 0 && y <= CLOUD_HEIGHT).toBe(true);
    }
  });

  it("示例的词都排得下，横排、竖排、斜排都有", async () => {
    for (const [scope, label] of [["month", "本月"], ["year", "今年"]] as const) {
      const list = (await report(scope, label)).words;
      const placed = layoutWords(list);
      for (const { text } of list) expect(placed.some((p) => p.text === text)).toBe(true);
      const angles = new Set(placed.map((p) => Math.abs(p.rotate)));
      expect(angles).toEqual(new Set([0, 45, 90]));
    }
  });

  it("没有词、次数都一样", () => {
    expect(layoutWords([])).toEqual([]);
    expect(layoutWords([{ text: " ", count: 3 }, { text: "甲", count: 0 }])).toEqual([]);
    expect(wordSize(3, 3, 3)).toBe(22);
  });

  it("转过角度的矩形按真实形状判断重叠", () => {
    const at = (x: number, y: number, rotate: 0 | -90 | -45) =>
      wordBox({ text: "很长的一个词", x, y, size: 10, rotate });
    expect(overlaps(at(0, 0, 0), at(20, 0, 0))).toBe(true);
    expect(overlaps(at(0, 0, -90), at(20, 0, -90))).toBe(false);
    expect(overlaps(at(0, 0, -45), at(20, 20, -45))).toBe(false);
  });
});

describe("小窗位置", () => {
  it("完成时间格子靠近屏幕顶端时，小窗翻到下方，靠近底部时在上方", () => {
    const bounds = { left: 108, top: 8, width: 374, height: 828 };
    const cell = { left: 178, top: 2, width: 34, height: 30 };
    const tip = { width: 196, height: 124 };
    const below = placeNear(cell, tip, bounds, "top");
    expect(below.placement).toBe("bottom");
    expect(below.top).toBeGreaterThan(cell.top + cell.height);
    expect(below.top + tip.height).toBeLessThan(bounds.top + bounds.height);
    const above = placeNear({ ...cell, top: 800 }, tip, bounds, "top");
    expect(above.placement).toBe("top");
    expect(above.top + tip.height).toBeLessThan(800);
  });


  it("中间居中，靠边往里收，尖角仍指着目标", () => {
    expect(placePopover(150, 160, 312)).toEqual({ left: 150, arrow: 0 });
    expect(placePopover(20, 160, 312)).toEqual({ left: 72, arrow: -52 });
    expect(placePopover(300, 160, 312)).toEqual({ left: 240, arrow: 60 });
    expect(placePopover(0, 160, 312).arrow).toBe(-62);
  });
});

describe("文字", () => {
  it("待处理事项右边的说明", () => {
    const item = { id: "1", title: "", late_days: 0, day: today, time: null as string | null };
    expect(pendingLabel({ ...item, late_days: 4 }, today)).toBe("顺延 4 天");
    expect(pendingLabel({ ...item, time: "16:30" }, today)).toBe("今天 16:30");
    expect(pendingLabel({ ...item, day: "2026-12-27" }, today)).toBe("明天");
    expect(pendingLabel({ ...item, day: null }, today)).toBe("没有日期");
  });

  it("小窗里的日期", () => {
    expect(recentDay(today, today, "week")).toBe("今天");
    expect(recentDay("2026-12-24", today, "week")).toBe("周四");
    expect(recentDay("2026-12-24", today, "month")).toBe("12/24");
  });

  it("词云标题跟着时间段走", () => {
    const titles = periodsOf("month", today).slice(0, 3).map((p) => wordCloudTitle(p, today));
    expect(titles).toEqual(["最近一月都在忙什么", "这个月都在忙什么", "上月都在忙什么"]);
  });
});

describe("示例数据", () => {
  it("三页的数字和画板一致", async () => {
    const week = await report("week", "本周");
    expect([week.done_count, percent(week.on_time_count, week.done_count), week.open_count]).toEqual([24, 88, 7]);
    expect(dailyAverage(week.days).toFixed(1)).toBe("4.0");
    const month = await report("month", "本月");
    expect([month.done_count, month.on_time_count, month.open_count]).toEqual([80, 68, 5]);
    expect([month.current_streak, month.active_days]).toEqual([20, 25]);
    const year = await report("year", "今年");
    expect([year.done_count, year.active_days, year.longest_streak]).toEqual([783, 299, 20]);
    expect(year.months.map((m) => m.done_count)).toEqual([52, 41, 63, 70, 58, 66, 49, 74, 81, 77, 72, 80]);
  });

  it("全年热力图的档位和画板一致", async () => {
    const year = await report("year", "今年");
    const levels = (month: string) =>
      year.days.filter((d) => d.day.startsWith(month)).map((d) => heatLevel(d.done_count)).join("");
    expect(levels("2026-01")).toBe("2111201201100101111321101120230");
    expect(levels("2026-12")).toBe("21221032212113212311322312");
  });

  it("按时率走势和今年的纪录", async () => {
    const year = await report("year", "今年");
    const period = periodsOf("year", today)[1];
    const points = onTimePoints(period, year.months, today);
    // 画板的百分比是手写的，有两个月用整数件数凑不出来，差 1 个点
    [71, 68, 74, 77, 73, 79, 76, 81, 84, 82, 83, 85].forEach((v, i) =>
      expect(Math.abs(points[i].value! - v)).toBeLessThanOrEqual(1),
    );
    expect(onTimeTrend(points)).toBe("比 1 月高 14 个点");
    expect(monthlyPoints(period, year.months, today)[11]).toMatchObject({ current: true, value: 80 });
    expect(yearRecords(year.days, year.months, year.longest_streak).map((r) => r.value)).toEqual([
      "8月4日 · 7 件", "9月 · 81 件", "20 天",
    ]);
  });

  it("每天的条目数等于那天的完成数", async () => {
    for (const { day, done_count } of (await report("month", "最近一月")).days) {
      expect(await sampleStatsSource.dayItems(day)).toHaveLength(done_count);
    }
  });
});
