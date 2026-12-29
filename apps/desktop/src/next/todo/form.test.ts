import { describe, expect, it, vi } from "vitest";
import { createDemoSource } from "../api/demo";
import { EMPTY_TODO } from "../sheet/value";
import { createTodo, saveTodo, toTodoForm } from "./form";

const today = "2026-12-26";
const none = new Map<string, string>();

async function cpa() {
  const source = createDemoSource(today);
  const todo = (await source.range(today, today)).find((t) => t.title.startsWith("CPA"))!;
  return { source, id: todo.id, form: toTodoForm(await source.show(todo.id), none) };
}

describe("编辑面板和待办来源之间", () => {
  it("原样保存不产生任何写入", async () => {
    const { source, id, form } = await cpa();
    const edit = vi.spyOn(source, "edit");
    expect(form.links).toHaveLength(1);
    expect(form.images.map((i) => i.title)).toEqual(["习题 第 42 页", "错题本 12月20日"]);
    expect(await saveTodo(source, id, form, structuredClone(form))).toBe(0);
    expect(edit).not.toHaveBeenCalled();
  });

  it("时间、子任务和附件一起改", async () => {
    const { source, id, form } = await cpa();
    const failed = await saveTodo(source, id, form, {
      ...form,
      schedule: { start: { day: today, time: "21:00", period: null }, end: null, all_day: false },
      children: [{ id: null, title: "第 1–10 题" }],
      links: [],
      images: [form.images[0], { id: null, title: "新", file: new File(["x"], "新.png"), preview: null }],
    });
    const after = toTodoForm(await source.show(id), none);
    expect(failed).toBe(0);
    expect(after.schedule.start?.time).toBe("21:00");
    expect(after.children.map((c) => c.title)).toEqual(["第 1–10 题"]);
    expect(after.links).toEqual([]);
    expect(after.images.map((i) => i.title)).toEqual(["习题 第 42 页", "新.png"]);
  });

  it("重复待办带着面板打开时的那一次去保存", async () => {
    const { source, id, form } = await cpa();
    const edit = vi.spyOn(source, "edit");
    const detail = { ...(await source.show(id)), repeat: "weekly" as const, occurrence: { day: today, state: "current" as const } };
    expect(toTodoForm(detail, none).repeat).toEqual({ unit: "weekly", interval: 1, weekdays: [] });
    await saveTodo(source, id, form, { ...form, notes: "改了" }, today);
    expect(edit).toHaveBeenCalledWith(id, { notes: "改了" }, today);
  });

  it("图片没传上时待办已经建好，报出张数", async () => {
    const source = createDemoSource(today);
    source.attachImage = () => Promise.reject(new Error("不支持"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const images = [{ id: null, title: "图", file: new File(["x"], "图.png"), preview: null }];
    expect(await createTodo(source, { ...EMPTY_TODO, title: "买票", images })).toBe(1);
    expect((await source.undated()).some((t) => t.title === "买票")).toBe(true);
  });
});
