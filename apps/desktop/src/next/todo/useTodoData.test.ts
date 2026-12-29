import { expect, it } from "vitest";
import { createDemoSource } from "../api/demo";
import { CALENDAR_EXTRAS, DEMO_TODAY } from "../api/demoCalendar";
import { groupTodos } from "../model/groups";
import { loadTodos } from "./useTodoData";

it("K4.5 待办页不列日程，哪一组都没有", async () => {
  const source = createDemoSource(DEMO_TODAY, CALENDAR_EXTRAS);
  const { tasks } = await loadTodos(source, DEMO_TODAY);
  const agenda = await source.dayAgenda(DEMO_TODAY);
  expect(agenda.planned.some((t) => t.kind === "event")).toBe(true);
  expect(tasks.filter((t) => t.event)).toEqual([]);
  const { today, next, undated } = groupTodos(tasks, DEMO_TODAY);
  expect(today.map((t) => t.title)).toContain("把评测结果整理成一页结论");
  expect(next.map((t) => t.title)).toContain("交体检表");
  expect(next.map((t) => t.title)).not.toContain("组会");
  expect(undated.length).toBeGreaterThan(0);
});
