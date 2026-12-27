import { describe, expect, it } from "vitest";
import { summarize } from "../model/tasks";
import { createDemoCalendar } from "./demo";

describe("日历示例数据", () => {
  it("26、27 号与画板的条目和完成数一致", async () => {
    const source = createDemoCalendar();
    const [d26, d27] = await source.days("2026-12-26", "2026-12-27");
    expect(d26).toMatchObject({ total: 6, open: 2, specials: [] });
    expect(d26.entries.slice(0, 3).map((e) => [e.label, e.kind])).toEqual([
      ["评测结论", "open"], ["财管习题", "open"], ["预约体检", "done"],
    ]);
    expect(d27).toMatchObject({ total: 4, open: 4 });
    expect(d27.entries[0]).toMatchObject({ label: "导师开会", kind: "timed" });
    expect(d27.specials[0].title).toBe("在一起 3 周年");
    expect(summarize((await source.plan("2026-12-27")).tasks)).toMatchObject({ done: 0, total: 4 });
  });

  it("24 号没做完的算延期，空白日不返回", async () => {
    const source = createDemoCalendar();
    expect((await source.days("2026-12-24", "2026-12-24"))[0].entries[0].kind).toBe("late");
    expect(await source.days("2026-12-30", "2026-12-30")).toEqual([]);
  });

  it("勾选后三处一起变", async () => {
    const source = createDemoCalendar();
    const before = await source.upcoming("2026-12-28", "2027-01-03");
    expect(before.filter((i) => i.kind === "task")).toHaveLength(5);
    const task = (await source.plan("2026-12-28")).tasks[0];
    await source.setDone(task.id, true);
    expect((await source.days("2026-12-28", "2026-12-28"))[0]).toMatchObject({ open: 0 });
    expect((await source.plan("2026-12-28")).tasks[0].done).toBe(true);
    expect((await source.upcoming("2026-12-28", "2027-01-03")).filter((i) => i.kind === "task")).toHaveLength(4);
  });
});
