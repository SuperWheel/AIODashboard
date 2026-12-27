import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tauriTodoSource as source } from "./source";

vi.mock("@tauri-apps/api/core");

const call = vi.mocked(invoke);
const day = "2026-12-26";
const url = "https://example.com/";

describe("tauriTodoSource", () => {
  beforeEach(() => {
    call.mockReset();
  });

  it("按日、月和任务 ID 查询", async () => {
    await source.dayAgenda(day);
    await source.monthSummary("2026-12");
    await source.show("t1");
    expect(call.mock.calls).toStrictEqual([
      ["todo_day_agenda", { day }],
      ["todo_month_summary", { month: "2026-12" }],
      ["todo_show", { id: "t1" }],
    ]);
  });

  it("单条和批量创建都保留嵌套的 plannedDay", async () => {
    const params = { title: "复习", notes: "第 6 章", plannedDay: day, links: [url] };
    await source.create({ ...params });
    await source.createBatch([{ ...params }, { title: "跑步" }]);
    expect(call.mock.calls).toStrictEqual([
      ["todo_create", { params }],
      ["todo_create_batch", { items: [params, { title: "跑步" }] }],
    ]);
  });

  it("编辑字段放在顶层，保留零值和布尔值", async () => {
    await source.edit("t1", { title: "习题", notes: "", sortOrder: 0 });
    await source.setDone("t1", false);
    await source.move("t1", day);
    await source.setDeleted("t1", true);
    expect(call.mock.calls).toStrictEqual([
      ["todo_edit", { id: "t1", title: "习题", notes: "", sortOrder: 0 }],
      ["todo_set_done", { id: "t1", done: false }],
      ["todo_move", { id: "t1", day }],
      ["todo_set_deleted", { id: "t1", deleted: true }],
    ]);
  });

  it("待办页和日历的查询用 012 的命令名", async () => {
    await source.range(day);
    await source.undated();
    await source.calendar(day, day);
    await source.tags();
    await source.createTag("学习", "#4C97D8");
    expect(call.mock.calls).toStrictEqual([
      ["todo_range", { from: day, to: undefined }], ["todo_undated"],
      ["todo_calendar", { from: day, to: day }], ["tag_list"],
      ["tag_create", { name: "学习", color: "#4C97D8" }],
    ]);
  });

  it("后端还不认的字段直接报错，不默默丢掉", async () => {
    await expect(source.edit("t1", { title: "a", tagId: null })).rejects.toThrow("后端还不支持");
    expect(call).not.toHaveBeenCalled();
  });

  it("添加附件用任务 ID，移除和排序用附件 ID", async () => {
    await source.attachLink("t1", url, "讲解");
    await source.detach("a1");
    await source.reorderAttachment("a2", 1.5);
    expect(call.mock.calls).toStrictEqual([
      ["todo_attach_link", { id: "t1", url, title: "讲解" }],
      ["todo_detach", { id: "a1" }],
      ["todo_reorder_attachment", { id: "a2", sortOrder: 1.5 }],
    ]);
  });

  it("将图片字节数组转换为 Uint8Array", async () => {
    call.mockResolvedValueOnce([0, 128, 255]);
    const bytes = await source.readImage("abc");
    expect(call.mock.calls).toStrictEqual([["todo_read_image", { sha256: "abc" }]]);
    expect(bytes).toStrictEqual(new Uint8Array([0, 128, 255]));
  });
});
