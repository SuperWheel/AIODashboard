import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import TaskDetailDialog from "../home/TaskDetailDialog";
import type { TaskItem } from "../model/types";
import ConfirmDialog from "../todo/ConfirmDialog";
import BottomNav from "./BottomNav";

// 静态渲染不执行浏览器布局副作用。
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const noop = () => {};

it("主导航保留五个可访问的入口和唯一当前页", () => {
  const html = renderToStaticMarkup(<BottomNav page="calendar" onNavigate={noop} />);
  expect(html.match(/data-press="icon"/g)).toHaveLength(5);
  expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  expect(html).toMatch(/aria-label="日历"[^>]*aria-current="page"/);
});

it("删除确认压暗背景，位于编辑面板之上", () => {
  const render = (open: boolean) => renderToStaticMarkup(
    <ConfirmDialog open={open} title="删除这条待办？" onConfirm={noop} onCancel={noop} />,
  );
  expect(render(false)).toBe("");
  const html = render(true);
  expect(html).toContain("z-index:46");
  expect(html).toContain("mo-sheet-scrim");
  expect(html).toContain('role="alertdialog"');
  expect(html).toContain('aria-label="删除这条待办？"');
  expect(html).toMatch(/>取消<.*>删除</);
});

it("任务详情为空时关闭，勾选状态和操作名称随任务同步", () => {
  const task: TaskItem = {
    id: "task-1", title: "买票", notes: "", done: false, tag: null, completedDay: null,
    schedule: { start: null, end: null, all_day: false }, createdAt: "2026-12-26T10:00:00Z",
    children: [], imageCount: 0, linkCount: 0, overdueDays: 0,
  };
  const render = (item: TaskItem | null) => renderToStaticMarkup(
    <TaskDetailDialog task={item} today="2026-12-26" onToggleDone={noop} onClose={noop}
      loadDetail={vi.fn()} loadImage={vi.fn()} />,
  );
  expect(render(null)).toBe("");
  const html = render(task);
  expect(html).toContain("z-index:40");
  expect(html).toContain("mo-popup nx-soft-glass");
  expect(html).toContain('aria-label="任务详情"');
  expect(html).toMatch(/role="checkbox"[^>]*aria-checked="false"[^>]*aria-label="完成：买票"/);
  expect(render({ ...task, done: true })).toMatch(/aria-checked="true"[^>]*aria-label="取消完成：买票"/);
});
