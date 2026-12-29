import { describe, expect, it, vi } from "vitest";
import { createDemoSource } from "../api/demo";
import { CALENDAR_EXTRAS, DEMO_TODAY } from "../api/demoCalendar";
import { createCalendarSource } from "./source";

const create = () => {
  const todo = createDemoSource(DEMO_TODAY, CALENDAR_EXTRAS);
  return { todo, source: createCalendarSource(todo) };
};

describe("由待办换算出日历", () => {
  it("27 号有四条，按时间排，日程单独标出", async () => {
    const [day] = await create().source.days("2026-12-27", "2026-12-27");
    expect(day).toMatchObject({ total: 4, open: 3, done: 0, events: 1 });
    expect(day.entries.map((e) => [e.label, e.kind])).toEqual([
      ["和导师开会", "event"], ["改完开题报告", "open"], ["给奶奶打电话", "open"], ["整理衣柜", "open"],
    ]);
  });

  it("24 号没做完的算延期，今天的清单也带上它", async () => {
    const { source } = create();
    expect((await source.days("2026-12-24", "2026-12-24"))[0].entries[0].kind).toBe("late");
    expect((await source.plan(DEMO_TODAY)).tasks[0]).toMatchObject({ overdueDays: 2 });
  });

  it("超过 124 天分几次查，合起来每天一项", async () => {
    const { todo, source } = create();
    const calendar = vi.spyOn(todo, "calendar");
    const days = await source.days("2026-10-01", "2027-02-07");
    expect(calendar.mock.calls).toEqual([["2026-10-01", "2027-02-01"], ["2027-02-02", "2027-02-07"]]);
    expect(new Set(days.map((d) => d.day)).size).toBe(130);
  });

  it("勾选和删除后，格子、清单、接下来一起变", async () => {
    const { source } = create();
    const titles = async () => (await source.upcoming("2026-12-28", "2027-01-03")).map((t) => t.title);
    expect(await titles()).toEqual(["组会", "交体检表", "跨年聚餐", "年终复盘", "去体检"]);
    const [form] = (await source.plan("2026-12-29")).tasks;
    await source.setDone(form.id, true);
    expect((await source.days("2026-12-29", "2026-12-29"))[0]).toMatchObject({ total: 1, open: 0 });
    expect((await source.plan("2026-12-29")).tasks[0].done).toBe(true);
    await source.remove((await source.plan("2026-12-28")).tasks[0].id);
    expect(await titles()).toEqual(["跨年聚餐", "年终复盘", "去体检"]);
  });
});
