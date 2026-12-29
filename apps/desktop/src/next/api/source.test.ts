import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateTodoParams } from "./types";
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

  it("单条和批量创建原样交给后端", async () => {
    const schedule = { start: { day, time: "20:00" }, end: { day, time: "21:00" }, all_day: false };
    const params: CreateTodoParams = {
      kind: "event", color: "#087F5B", reminders: [0, 15], title: "复习", notes: "第 6 章", schedule, tagId: "tag_1", links: [url] };
    await source.create({ ...params });
    await source.createBatch([{ ...params }, { title: "跑步" }]);
    expect(call.mock.calls).toStrictEqual([
      ["todo_create", { params }],
      ["todo_create_batch", { items: [params, { title: "跑步" }] }],
    ]);
  });

  it("编辑的字段放进 patch，null 表示清除，保留零值和布尔值", async () => {
    await source.edit("t1", { kind: "todo", reminders: [], notes: "", sortOrder: 0, tagId: null }, "2026-12-28");
    await source.setDone("t1", false, "2026-12-28");
    await source.move("t1", day);
    await source.setDeleted("t1", true);
    await source.setDeletedMany(["t1", "t2"], true);
    expect(call.mock.calls).toStrictEqual([
      ["todo_edit", { id: "t1", patch: { kind: "todo", reminders: [], notes: "", sortOrder: 0, tagId: null }, occurrence: "2026-12-28" }],
      ["todo_set_done", { id: "t1", done: false, occurrence: "2026-12-28" }],
      ["todo_move", { id: "t1", day }],
      ["todo_set_deleted", { id: "t1", deleted: true }],
      ["todo_set_deleted_many", { ids: ["t1", "t2"], deleted: true }],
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

  it("选的图片把内容交给后端", async () => {
    await source.attachImage("t1", new File([new Uint8Array([1, 2])], "票.png"));
    expect(call.mock.calls).toStrictEqual([
      ["todo_attach_image_bytes", { id: "t1", bytes: new Uint8Array([1, 2]), title: "票.png" }],
    ]);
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
