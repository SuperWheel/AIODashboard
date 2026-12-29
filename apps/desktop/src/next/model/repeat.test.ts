import { describe, expect, it } from "vitest";
import type { DayAgenda, Schedule, TodoRepeat, TodoView } from "../api/types";
import { beforeRegroup } from "../home/useTaskPositions";
import { deleteQuestion } from "./deletion";
import { groupTodos } from "./groups";
import { repeatText, taskKey, todoIds, todoRef } from "./repeat";
import { applyDeleted, applyDone, buildTasks, buildTodayTasks, findTask, taskChips, whenLabel } from "./tasks";

const today = "2026-12-28";
const lastWeek = "2026-12-21";
const nextWeek = "2027-01-04";
const at = (day: string, time: string | null = null): Schedule => ({
  start: { day, time, period: null }, end: null, all_day: false,
});

function weekly(day: string, state: "done" | "current" | "missed" | "upcoming", fields: Partial<TodoView> = {}): TodoView {
  const schedule = at(day, "09:00");
  const done = state === "done";
  return {
    id: "tdo_1", title: "组会", notes: "", schedule, effective: schedule, effective_from: "self",
    repeat: "weekly", occurrence: { day, state },
    location: "", remind_minutes: null, remind_at: null, tag_id: null, parent_id: null,
    status: done ? "done" : "open", completed_at: null, completed_day: done ? today : null, sort_order: 0,
    created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", deleted_at: null,
    is_overdue: false, overdue_days: 0, carried_forward: false,
    ...fields,
  };
}
const child = (day: string, state: "done" | "current" | "upcoming") =>
  weekly(day, state, { id: "tdo_c", title: "订会议室", parent_id: "tdo_1", repeat: "none" });
const key = (day: string) => `tdo_1@${day}`;

describe("条目标识", () => {
  it("不重复的就是编号，重复的带上哪一次，能原样拆开", () => {
    expect(taskKey("tdo_1", null)).toBe("tdo_1");
    expect(taskKey("tdo_1", { day: today })).toBe(key(today));
    expect(todoRef("tdo_1")).toEqual({ id: "tdo_1" });
    expect(todoRef(key(today))).toEqual({ id: "tdo_1", occurrence: today });
  });

  it("同一条选了两次只留一个编号", () => {
    expect(todoIds([key(lastWeek), key(today), "tdo_2"])).toEqual(["tdo_1", "tdo_2"]);
  });
});

describe("同一编号的几次同时在屏幕上", () => {
  const agenda: DayAgenda = {
    day: today, carried: [], child_due: [], done_count: 1, total_count: 2,
    planned: [weekly(today, "current", { children: [child(today, "current")] })],
    completed_earlier: [weekly(lastWeek, "done")],
  };
  const tasks = buildTodayTasks(agenda, [], [weekly(nextWeek, "upcoming", { children: [child(nextWeek, "upcoming")] })]);

  it("每一次各是一张卡片", () => {
    expect(tasks.map((t) => t.id).sort()).toEqual([key(lastWeek), key(today), key(nextWeek)].sort());
    expect(groupTodos(tasks, today).next.map((t) => t.id)).toEqual([key(nextWeek)]);
  });

  it("勾一个不影响另一个，子任务同样", () => {
    const done = applyDone(tasks, key(today), true);
    expect(done.filter((t) => t.done).map((t) => t.id).sort()).toEqual([key(lastWeek), key(today)].sort());
    const sub = applyDone(tasks, `tdo_c@${today}`, true);
    expect(findTask(sub, `tdo_c@${today}`)?.done).toBe(true);
    expect(findTask(sub, `tdo_c@${nextWeek}`)?.done).toBe(false);
    expect(applyDone(done, key(today), false).filter((t) => t.done)).toHaveLength(1);
  });

  it("删的是整条，几次一起消失", () => {
    expect(applyDeleted(tasks, new Set([key(today)]))).toEqual([]);
    const left = applyDeleted(tasks, new Set([`tdo_c@${today}`]));
    expect(left).toHaveLength(3);
    expect(left.every((t) => t.children.length === 0)).toBe(true);
  });

  it("单独返回的子任务收进同一次的父任务", () => {
    const merged = buildTasks([
      weekly(today, "current", { children: [] }), weekly(nextWeek, "upcoming", { children: [] }),
      child(nextWeek, "upcoming"),
    ]);
    expect(findTask(merged, key(today))!.children).toEqual([]);
    expect(findTask(merged, key(nextWeek))!.children.map((c) => c.id)).toEqual([`tdo_c@${nextWeek}`]);
  });

  it("做完后多出下一次，直接按新的列表排", () => {
    const row = (day: string, done: boolean) => ({ id: key(day), done });
    const next = [[row(nextWeek, false)], [row(today, true)]];
    expect(beforeRegroup([[row(today, false)], []], next)).toBe(next);
  });
});

describe("写法", () => {
  const [task] = buildTasks([weekly(today, "current")]);

  it("时间后面写每周；没有钟点时只写每周", () => {
    expect(taskChips(task, today)[0]).toEqual({ kind: "time", text: "09:00 · 每周" });
    expect(taskChips(task, today, { dayLabel: "full" })[0].text).toBe("今天 09:00 · 每周");
    expect(taskChips({ ...task, schedule: at(today) }, today)[0].text).toBe("每周");
    expect(taskChips({ ...task, repeat: undefined }, today)[0].text).toBe("09:00");
  });

  it("与后端相同的写法（022 ADDED-5）", () => {
    const text = (unit: TodoRepeat, interval = 1, weekdays: number[] = []) => repeatText({ unit, interval, weekdays });
    expect([text("none"), text("daily"), text("weekly"), text("monthly"), text("yearly")])
      .toEqual(["不重复", "每天", "每周", "每月", "每年"]);
    expect([text("daily", 2), text("weekly", 2), text("monthly", 2), text("yearly", 99)])
      .toEqual(["每 2 天", "每 2 周", "每 2 个月", "每 99 年"]);
    expect(text("weekly", 1, [1, 2, 3, 4, 5])).toBe("工作日");
    expect(text("weekly", 2, [1, 2, 3, 4, 5])).toBe("每 2 周 · 周一至周五");
    expect(text("weekly", 1, [3, 7])).toBe("每周 · 周三、周日");
    expect(text("weekly", 2, [3, 7])).toBe("每 2 周 · 周三、周日");
  });

  it("列表和详情用新的写法", () => {
    const [biweekly] = buildTasks([weekly(today, "current", { repeat_interval: 2, repeat_weekdays: [1, 4] })]);
    expect(taskChips(biweekly, today)[0].text).toBe("09:00 · 每 2 周 · 周一、周四");
    expect(whenLabel(biweekly, today)).toBe("今天 09:00 · 每 2 周 · 周一、周四");
  });

  it("延期的和写完成日的不加", () => {
    expect(taskChips({ ...task, overdueDays: 2 }, today)[0].text).toBe("延期 2 天");
    expect(taskChips({ ...task, done: true, completedDay: today }, today, { dayLabel: "completed" })[0].text).toBe("今天");
  });

  it("详情里也写", () => {
    expect(whenLabel(task, today)).toBe("今天 09:00 · 每周");
    expect(whenLabel({ ...task, overdueDays: 2 }, today)).toBe("12月28日 · 延期 2 天 · 每周");
  });

  it("删除前写明历史也会删，同一条选两次只算一条", () => {
    const tasks = buildTasks([weekly(today, "current"), weekly(lastWeek, "done")]);
    expect(deleteQuestion(tasks)).toBe("删除这条待办？以前完成的记录也会一起删除");
    expect(deleteQuestion([{ ...task, repeat: undefined }])).toBe("删除这条待办？");
  });
});
