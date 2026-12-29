import { describe, expect, it } from "vitest";
import type { Schedule } from "../api/types";
import {
  addReminder, canAddReminder, customMinutes, customReminders, leadText, MAX_REMINDERS, momentText, REMIND_PRESETS,
  remindMoments, remindNote, remindValue, toggleReminder,
} from "./remind";

const due = (day: string | null, time: string | null): Schedule =>
  ({ start: null, end: { day, time }, all_day: false });
const report = due("2026-12-28", "15:00");
const meeting: Schedule = {
  start: { day: "2026-12-28", time: "15:00" }, end: { day: "2026-12-28", time: "16:00" }, all_day: false,
};
const trip: Schedule = { start: { day: "2026-12-28", time: null }, end: { day: "2026-12-30", time: null }, all_day: true };

describe("面板那一行", () => {
  it.each([
    [[], "不提醒"],
    [[0], "准时"],
    [[15], "提前 15 分钟"],
    [[0, 15], "准时、提前 15 分钟"],
    [[0, 1440], "准时、提前 1 天"],
    [[15, 1440], "提前 15 分钟、1 天"],
    [[0, 15, 1440], "3 个提醒"],
    [[0, 5, 15, 30, 60], "5 个提醒"],
  ])("%j → %s", (reminders, text) => {
    expect(remindValue(reminders)).toBe(text);
  });

  it("胶囊上的字：用能整除的最大单位", () => {
    expect(REMIND_PRESETS.map(leadText)).toEqual([
      "准时", "5 分钟", "15 分钟", "30 分钟", "1 小时", "2 小时", "1 天", "1 周",
    ]);
    expect([95, 180, 2880, 20160].map(leadText)).toEqual(["95 分钟", "3 小时", "2 天", "2 周"]);
  });
});

describe("自定义", () => {
  it("换算成分钟", () => {
    expect(customMinutes(2, "hour")).toBe(120);
    expect(customMinutes(1, "week")).toBe(10080);
    expect(customMinutes(99, "minute")).toBe(99);
    expect(customMinutes(3, "day")).toBe(4320);
  });

  it("数字只收 1–99，总共不超过 366 天", () => {
    expect(customMinutes(52, "week")).toBe(524160);
    expect(customMinutes(53, "week")).toBeNull();
    for (const bad of [0, 100, 1.5, NaN]) expect(customMinutes(bad, "minute")).toBeNull();
  });

  it("加上后从小到大排；和已有的重复不加；和预设相同就是那枚预设", () => {
    expect(addReminder([0, 1440], 95)).toEqual([0, 95, 1440]);
    const same = [0, 120];
    expect(addReminder(same, customMinutes(2, "hour")!)).toBe(same);
    expect(customReminders(addReminder([0], 120))).toEqual([]);
    expect(customReminders([0, 95, 120, 4320])).toEqual([95, 4320]);
  });

  it("到 5 个后不能再加，已选的还能去掉", () => {
    const full = [0, 5, 15, 30, 60];
    expect(full).toHaveLength(MAX_REMINDERS);
    expect(canAddReminder(full, 120)).toBe(false);
    expect(addReminder(full, 120)).toBe(full);
    expect(toggleReminder(full, 120)).toBe(full);
    expect(toggleReminder(full, 15)).toEqual([0, 5, 30, 60]);
    expect(canAddReminder([0], null)).toBe(false);
    expect(canAddReminder([0], 527040)).toBe(true);
    expect(canAddReminder([0], 527041)).toBe(false);
  });
});

describe("提醒的时刻", () => {
  it("待办按到期，日程按开始；没有钟点按 09:00；和提醒一一对应", () => {
    expect(remindMoments(report, [0, 15, 1440])).toEqual(["2026-12-28T15:00", "2026-12-28T14:45", "2026-12-27T15:00"]);
    expect(remindMoments(meeting, [15])).toEqual(["2026-12-28T14:45"]);
    expect(remindMoments(due("2026-12-28", null), [0, 1440])).toEqual(["2026-12-28T09:00", "2026-12-27T09:00"]);
    expect(remindMoments(trip, [0])).toEqual(["2026-12-28T09:00"]);
    expect(remindMoments(due("2027-01-01", "00:10"), [15])).toEqual(["2026-12-31T23:55"]);
    expect(remindMoments({ start: null, end: null, all_day: false }, [0])).toEqual([]);
    expect(remindMoments(due(null, "10:00"), [0])).toEqual([]);
  });

  it("说明按时间先后，同一天的日期只写一次", () => {
    expect(remindNote(report, [15, 180, 1440])).toBe("12月27日 15:00、12月28日 12:00、14:45 提醒");
    expect(remindNote(report, [0])).toBe("12月28日 15:00 提醒");
    expect(remindNote(due("2026-12-28", null), [0, 1440])).toBe("12月27日 09:00、12月28日 09:00 提醒");
    expect(remindNote(report, [])).toBe("不提醒");
  });

  it("「自定义」那行右边写这次会加上的时刻", () => {
    expect(momentText(report, 180)).toBe("12月28日 12:00");
    expect(momentText(report, null)).toBe("");
  });
});
