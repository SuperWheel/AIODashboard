import { describe, expect, it } from "vitest";
import { createDemoSource } from "./demo";

const today = "2026-12-26";
const earlier = "2026-12-24";

describe("createDemoSource", () => {
  it("20 周的 139 天合计完成 265 项，月内其余日期补零", async () => {
    const source = createDemoSource(today);
    const months = await Promise.all(
      ["08", "09", "10", "11", "12"].map((month) => source.monthSummary(`2026-${month}`)),
    );
    expect(months.map((month) => month.length)).toEqual([31, 30, 31, 30, 31]);
    const days = months.flat();
    const range = days.filter(({ day }) => day >= "2026-08-10" && day <= today);
    expect(range).toHaveLength(139);
    expect(range.reduce((sum, day) => sum + day.done_count, 0)).toBe(265);
    expect(range[0].done_count).toBe(1);
    expect(range[138].done_count).toBe(4);
    expect(range.filter((day) => day.done_count === 8).map((day) => day.day)).toEqual([
      "2026-08-27", "2026-08-30", "2026-09-29", "2026-10-16",
    ]);
    for (const day of days) {
      if (day.day < "2026-08-10" || day.day > today) expect(day.done_count).toBe(0);
      expect(day.planned_count).toBe(day.done_count);
      expect(day.open_count).toBe(0);
      expect(day.carried_count).toBe(0);
    }
  });

  it("非周六也将最后一天对齐今天", async () => {
    const source = createDemoSource("2026-12-27");
    const december = await source.monthSummary("2026-12");
    expect(december.slice(21, 28).map((day) => day.done_count)).toEqual([1, 1, 5, 3, 3, 4, 0]);
  });

  it("日程按设计稿分组，详情单独提供附件", async () => {
    const source = createDemoSource(today);
    const { planned, carried, completed_earlier } = await source.dayAgenda(today);
    expect(carried).toHaveLength(1);
    expect(carried[0]).toMatchObject({
      title: "回复导师邮件，确认开题时间",
      planned_day: earlier,
      is_overdue: true,
      overdue_days: 2,
    });
    expect(carried[0].children?.map((item) => [item.title, item.status])).toEqual([
      ["发出邮件，等回复", "open"],
      ["查导师这周的空档", "done"],
      ["写好邮件草稿", "done"],
      ["附上开题报告初稿", "done"],
    ]);
    expect(completed_earlier).toEqual([]);
    expect(planned.map((item) => [item.title, item.status, item.time?.value ?? null])).toEqual([
      ["CPA 财管：第 6 章习题 30 道", "open", "20:00"],
      ["把评测结果整理成一页结论", "open", "16:30"],
      ["预约周五的体检", "done", null],
      ["给妈妈回电话", "done", null],
      ["晨跑 3 公里", "done", "07:00"],
      ["提交报销单", "done", null],
    ]);
    expect(planned[0]).toMatchObject({
      time: { kind: "at", value: "20:00" },
    });
    expect(planned[1]).toMatchObject({ time: { kind: "at", value: "16:30" } });
    expect(planned[4]).toMatchObject({ time: { kind: "at", value: "07:00" } });
    for (const todo of [...carried, ...planned, ...carried[0].children!]) {
      expect(todo).not.toHaveProperty("link_count");
      expect(todo).not.toHaveProperty("image_count");
      expect(todo).not.toHaveProperty("attachments");
    }
    const cpa = await source.show(planned[0].id);
    expect(cpa.created_at).toBe(new Date(2026, 11, 24, 12).toISOString());
    expect(cpa.notes).toBe("做完对一遍答案，错题抄到错题本，重点看资本成本那几道。");
    expect(cpa.attachments).toMatchObject([
      { kind: "link", title: "第 6 章 资本成本 · 习题讲解", url: "https://example.com/" },
      { kind: "image", title: "习题 第 42 页" },
      { kind: "image", title: "错题本 12月20日" },
    ]);
    for (const item of [carried[0], planned[5]]) {
      expect((await source.show(item.id)).attachments).toMatchObject([{ kind: "link" }]);
    }
    await expect(source.show("missing")).rejects.toThrow();
  });

  it("延期任务完成后进入 completed_earlier，撤销后恢复延期", async () => {
    const source = createDemoSource(today);
    const initial = await source.dayAgenda(today);
    const { id } = initial.carried[0];
    const done = await source.setDone(id, true);
    expect(done.completed_at).toEqual(expect.any(String));
    expect(done.completed_day).toBe(today);
    const agenda = await source.dayAgenda(today);
    expect(agenda.carried).toEqual([]);
    expect(agenda.completed_earlier).toMatchObject([
      { id, status: "done", is_overdue: false, overdue_days: 0 },
    ]);
    expect(await source.show(id)).toMatchObject({ ...done, is_overdue: false });
    await source.setDone(id, false);
    expect(await source.dayAgenda(today)).toEqual(initial);
  });

  it("子任务的详情与父任务中的完成状态同步", async () => {
    const source = createDemoSource(today);
    const { carried } = await source.dayAgenda(today);
    const child = carried[0].children![0];
    await source.setDone(child.id, true);
    const detail = await source.show(child.id);
    expect(detail).toMatchObject({
      status: "done", completed_day: today, is_overdue: false, attachments: [],
    });
    expect((await source.dayAgenda(today)).carried[0].children![0].status).toBe("done");
    await source.setDone(child.id, false);
    expect(await source.show(child.id)).toMatchObject({ ...child, completed_at: null });
  });

  it("修改查询结果不会影响后续读取", async () => {
    const source = createDemoSource(today);
    const { planned, carried } = await source.dayAgenda(today);
    planned[0].title = "改名";
    planned[0].time!.value = "10:00";
    carried[0].children![0].status = "done";
    carried[0].children!.pop();
    const detail = await source.show(planned[0].id);
    detail.attachments[0].title = "改名";
    const fresh = await source.dayAgenda(today);
    expect(fresh.planned[0].title).toBe("CPA 财管：第 6 章习题 30 道");
    expect(fresh.planned[0].time?.value).toBe("20:00");
    expect(fresh.carried[0].children).toHaveLength(4);
    expect(fresh.carried[0].children![0].status).toBe("open");
    expect((await source.show(detail.id)).attachments[0].title).toBe("第 6 章 资本成本 · 习题讲解");
  });

  it("新增、移动、删除恢复及链接排序只影响当前实例", async () => {
    const source = createDemoSource(today);
    const tomorrow = "2026-12-27";
    const { id } = await source.create({ title: "复习", links: ["https://example.com/a"] });
    await source.createBatch([{ title: "整理", plannedDay: tomorrow }, { title: "洗衣" }]);
    await source.edit(id, { title: "复习财管", sortOrder: 0 });
    await source.move(id, tomorrow);
    const agenda = await source.dayAgenda(tomorrow);
    expect(agenda.planned.map((item) => item.title)).toEqual(["复习财管", "整理"]);
    await source.setDeleted(id, true);
    expect((await source.dayAgenda(tomorrow)).planned).toHaveLength(1);
    await source.setDeleted(id, false);
    expect(await source.dayAgenda(tomorrow)).toEqual(agenda);
    const link = await source.attachLink(id, "https://example.com/b", "题库");
    await source.reorderAttachment(link.id, -1);
    expect((await source.show(id)).attachments[0].id).toBe(link.id);
    await source.detach(link.id);
    expect((await source.show(id)).attachments).toMatchObject([{ url: "https://example.com/a" }]);
    expect((await createDemoSource(today).dayAgenda(tomorrow)).planned).toEqual([]);
  });
});
