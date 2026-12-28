import { describe, expect, it } from "vitest";
import {
  clearEnd, clearStart, draftOf, EMPTY_SCHEDULE, pickRepeat, repeatAfter, repeatProblem, setStartDay,
  type ScheduleDraft,
} from "./schedule";
import type { TodoFormValue } from "./types";
import { EMPTY_TODO, toCreateParams, todoChanges } from "./value";

const today = "2026-12-28";
const empty = draftOf(EMPTY_SCHEDULE);
const span = (startDay: string, endDay: string): ScheduleDraft => ({ ...empty, startDay, endDay, allDay: true });

describe("重复和日期的联动", () => {
  it("没有日期时选重复，开始自动填今天", () => {
    expect(pickRepeat(empty, "weekly", today).startDay).toBe(today);
    expect(pickRepeat(empty, "none", today)).toEqual(empty);
  });

  it("已有日期的不动，只填了截止也算有", () => {
    const deadline = { ...empty, endDay: "2026-12-30" };
    expect(pickRepeat(deadline, "monthly", today)).toEqual(deadline);
  });

  it("日期都清掉才回到不重复", () => {
    const both = span(today, today);
    expect(repeatAfter(clearStart(both), "weekly")).toBe("weekly");
    expect(repeatAfter(clearEnd(clearStart(both)), "weekly")).toBe("none");
  });
});

describe("一次的长度要短于间隔", () => {
  it.each([
    ["daily", "2026-12-28", "2026-12-29", "每天重复的安排不能跨到第二天"],
    ["weekly", "2027-01-03", "2027-01-04", "每周重复的安排最长 7 天"],
    ["monthly", "2027-01-24", "2027-01-25", "每月重复的安排最长 28 天"],
    ["yearly", "2027-12-27", "2027-12-28", "每年重复的安排最长 365 天"],
  ] as const)("%s", (rule, fits, tooLong, reason) => {
    expect(repeatProblem(span(today, fits), rule)).toBeNull();
    expect(repeatProblem(span(today, tooLong), rule)).toBe(reason);
  });

  it("不重复或只有一头时没有限制", () => {
    expect(repeatProblem(span(today, "2027-12-28"), "none")).toBeNull();
    expect(repeatProblem(setStartDay(empty, today), "daily")).toBeNull();
  });
});

describe("保存参数", () => {
  const weekly: TodoFormValue = {
    ...EMPTY_TODO, title: "组会", repeat: "weekly",
    schedule: { start: { day: today, time: "09:00", period: null }, end: null, all_day: false },
  };

  it("新建时重复才带上", () => {
    expect(toCreateParams(weekly).repeat).toBe("weekly");
    expect(toCreateParams({ ...weekly, repeat: "none" })).not.toHaveProperty("repeat");
  });

  it("编辑时有变化才传，改成不重复也要传", () => {
    expect(todoChanges(weekly, { ...weekly, title: "周会" }).patch).toEqual({ title: "周会" });
    expect(todoChanges(weekly, { ...weekly, repeat: "none" }).patch).toEqual({ repeat: "none" });
  });
});
