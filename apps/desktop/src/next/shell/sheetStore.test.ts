import { expect, it, vi } from "vitest";
import { createSheetStore } from "./sheetStore";

it("打开面板只通知当前外壳的订阅者，取消订阅后可以重新挂载", () => {
  const store = createSheetStore();
  const other = createSheetStore();
  const layer = vi.fn();
  const unrelated = vi.fn();
  other.subscribe(unrelated);
  const off = store.subscribe(layer);
  off();
  store.subscribe(layer);
  store.show({ kind: "newTodo" });
  expect(layer).toHaveBeenCalledTimes(1);
  expect(unrelated).not.toHaveBeenCalled();
  expect(other.getSnapshot().sheet).toBeNull();
  expect(store.getSnapshot().sheet?.content.kind).toBe("newTodo");
  expect(store.getSnapshot()).toBe(store.getSnapshot());
});

it("小球只收到开关变化，确认、保存、标签和面板替换只通知面板层", async () => {
  const store = createSheetStore();
  const layer = vi.fn();
  const open = vi.fn(store.open.getSnapshot);
  store.subscribe(layer);
  const off = store.open.subscribe(open);
  expect(store.open.getSnapshot()).toBe(false);
  const pending = store.confirm("删除？");
  expect(store.open.getSnapshot()).toBe(false);
  store.getSnapshot().question?.answer(true);
  await expect(pending).resolves.toBe(true);
  expect(store.getSnapshot().question).toBeNull();
  store.show({ kind: "newTodo" });
  store.setSaving(store.seq, true);
  store.setTags([]);
  store.show({ kind: "create", date: "2026-12-29" });
  expect(store.open.getSnapshot()).toBe(true);
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveReturnedWith(true);
  expect(layer).toHaveBeenCalledTimes(6);
  store.close(store.seq);
  expect(open).toHaveBeenCalledTimes(2);
  expect(open).toHaveLastReturnedWith(false);
  off();
  store.show({ kind: "newTodo" });
  expect(open).toHaveBeenCalledTimes(2);
});

it("旧保存的关闭和收尾都不能影响新会话，失败后当前面板还在", () => {
  const store = createSheetStore();
  store.show({ kind: "newTodo" });
  const first = store.seq;
  store.setSaving(first, true);
  store.show({ kind: "newTodo" });
  const next = store.seq;
  expect(next).toBeGreaterThan(first);
  expect(store.getSnapshot().saving).toBe(false);
  store.setSaving(first, true);
  expect(store.getSnapshot().saving).toBe(false);
  store.setSaving(next, true);
  const before = store.getSnapshot();
  store.close(first);
  store.setSaving(first, false);
  expect(store.getSnapshot()).toBe(before);
  expect(before.saving).toBe(true);
  store.setSaving(next, false);
  expect(store.getSnapshot().sheet).toBe(before.sheet);
  expect(store.getSnapshot().saving).toBe(false);
});
