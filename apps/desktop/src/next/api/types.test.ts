import { describe, expect, expectTypeOf, it } from "vitest";
import type { StatsReport } from "../stats/types";
import type {
  CreateTodoParams, DayCounts, Schedule, Todo, TodoHeatmap, TodoPatch, TodoView,
} from "./types";

/** 023 spec「给前端和命令行的契约」。对不上时是类型检查不过（npm run build）。 */
const due: Schedule = { start: null, end: { day: "2026-12-28", time: "15:00" }, all_day: false };
const span: Schedule = {
  start: { day: "2026-12-28", time: "15:00" }, end: { day: "2026-12-28", time: "16:00" }, all_day: false,
};
const row = {
  id: "tdo_1", title: "交报告", notes: "", schedule: due, location: "", tag_id: null, parent_id: null,
  completed_at: null, completed_day: null, sort_order: 0, created_at: "", updated_at: "", deleted_at: null,
};
const todo = { ...row, kind: "todo", color: null, reminders: [0, 15], status: "open" } satisfies Todo;
const view = {
  ...todo, effective: due, effective_from: "self", event_state: null, is_overdue: true, overdue_days: 0,
  remind_times: ["2026-12-28T15:00", "2026-12-28T14:45"], carried_forward: false,
} satisfies TodoView;
const event = {
  ...view, kind: "event", schedule: span, effective: span, color: "#4C97D8", event_state: "ongoing", is_overdue: false,
} satisfies TodoView;

describe("023 契约的类型", () => {
  it("待办和日程的示例对象都能过类型检查", () => {
    expect(event.remind_times).toHaveLength(event.reminders.length);
    expectTypeOf<Todo["kind"]>().toEqualTypeOf<"todo" | "event">();
    expectTypeOf<Todo["color"]>().toEqualTypeOf<string | null>();
    expectTypeOf<Todo["reminders"]>().toEqualTypeOf<number[]>();
    expectTypeOf<TodoView["event_state"]>().toEqualTypeOf<"upcoming" | "ongoing" | "ended" | null>();
    expectTypeOf<TodoView["effective_from"]>().toEqualTypeOf<"self" | "parent">();
    expectTypeOf<TodoView["remind_times"]>().toEqualTypeOf<string[]>();
  });

  it("去掉的字段不在类型里", () => {
    expectTypeOf<Todo>().not.toHaveProperty("remind_minutes");
    expectTypeOf<TodoView>().not.toHaveProperty("remind_at");
    expectTypeOf<NonNullable<Schedule["start"]>>().toEqualTypeOf<{ day: string | null; time: string | null }>();
    expectTypeOf<CreateTodoParams>().not.toHaveProperty("remindMinutes");
    expectTypeOf<TodoPatch>().not.toHaveProperty("remindMinutes");
  });

  it("新建和修改能带类型、颜色、几个提醒", () => {
    const params: CreateTodoParams = { title: "周会", kind: "event", schedule: span, color: "#087F5B", reminders: [] };
    const patch: TodoPatch = { kind: "todo", schedule: due, reminders: [0, 1440] };
    expect([params.kind, patch.kind]).toEqual(["event", "todo"]);
  });

  it("汇总和统计另给日程的件数", () => {
    expectTypeOf<DayCounts["event_count"]>().toEqualTypeOf<number>();
    expectTypeOf<DayCounts["ended_event_count"]>().toEqualTypeOf<number>();
    expectTypeOf<TodoHeatmap["days"][number]["event_count"]>().toEqualTypeOf<number>();
    expectTypeOf<StatsReport["event_count"]>().toEqualTypeOf<number>();
    expectTypeOf<StatsReport["days"][number]["event_count"]>().toEqualTypeOf<number>();
  });
});
