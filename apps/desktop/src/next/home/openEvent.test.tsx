import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { TodoSource } from "../api/source";
import { dueAt } from "../model/schedule";
import type { TaskItem } from "../model/types";
import { MotionRoot } from "../motion";
import { openOnTap } from "./eventTap";
import HomePage from "./HomePage";
import type TaskCard from "./TaskCard";

// 静态渲染点不了，记下首页交给每一行的回调
const seen = vi.hoisted(() => ({ rows: [] as unknown[], tasks: [] as unknown[] }));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});
vi.mock("./TaskCard", () => ({ default: (props: unknown) => { seen.rows.push(props); return null; } }));
vi.mock("./useHomeData", () => ({
  useHomeData: () => ({
    tasks: seen.tasks, failed: false, reload() {}, toggleDone() {}, heatmap: { cells: [], total: 0, streak: 0 },
  }),
}));

const day = "2026-12-29";
const row = (title: string, fields: Partial<TaskItem> = {}): TaskItem => ({
  id: title, title, notes: "", done: false, schedule: dueAt(day, "15:00"), completedDay: null, tag: null,
  overdueDays: 0, linkCount: 0, imageCount: 0, createdAt: "2026-12-26T00:00:00Z", children: [], ...fields,
});

it("首页点日程行打开编辑面板；待办行点了没有反应，长按仍是详情", () => {
  seen.tasks = [row("周会", { event: { state: "upcoming", color: "#C08424" } }), row("交报告")];
  const onEditTodo = vi.fn();
  renderToStaticMarkup(
    <MotionRoot>
      <HomePage source={{} as TodoSource} active refreshKey={0} weekStart={0} onOpenTodo={() => {}} onEditTodo={onEditTodo} />
    </MotionRoot>,
  );
  const rows = seen.rows as ComponentProps<typeof TaskCard>[];
  expect(rows.map((r) => r.task.title)).toEqual(["周会", "交报告"]);
  const [event, todo] = rows.map((r) => openOnTap(r.task, r.onOpenEvent));
  event?.();
  expect(onEditTodo.mock.calls).toEqual([["周会"]]);
  expect(todo).toBeUndefined();
  expect(rows[0].onOpenDetail).not.toBe(onEditTodo);
});
