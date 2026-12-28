import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import * as dayIcons from "../days/icons";
import Hero from "../home/Hero";
import { TrashIcon } from "../home/icons";
import TaskCard from "../home/TaskCard";
import type { HeatmapModel, TaskItem } from "../model/types";
import { MotionRoot } from "../motion";
import * as modelIcons from "../settings/model/icons";
import * as sheetIcons from "../sheet/icons";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const render = (node: ReactElement) => renderToStaticMarkup(<MotionRoot>{node}</MotionRoot>);

describe("总览页头", () => {
  const now = new Date(2026, 11, 26, 19, 24);
  const heatmap: HeatmapModel = { cells: [], total: 0, streak: 0 };
  const hero = (summary: { total: number; done: number; remaining: number } | null) =>
    render(<Hero now={now} summary={summary} heatmap={heatmap} />);

  it("置顶后的那一行一开始看不见、也点不到，里面是今天的进度", () => {
    const html = hero({ total: 7, done: 4, remaining: 3 });
    const pinned = html.slice(html.indexOf("inert"));
    expect(pinned).toMatch(/^inert=""[^>]*opacity:0/);
    expect(pinned).toContain('aria-label="已完成 4 件，共 7 件"');
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it("没读到或今天没有安排时，不写进度", () => {
    expect(hero(null)).not.toContain("已完成");
    expect(hero({ total: 0, done: 0, remaining: 0 })).not.toContain("已完成");
  });
});

describe("左滑的编辑钮", () => {
  const noop = () => {};
  const task: TaskItem = {
    id: "a", title: "写周报", notes: "", done: false, schedule: { start: null, end: null, all_day: true }, completedDay: null,
    tag: null, overdueDays: 0, linkCount: 0, imageCount: 0, createdAt: "2026-12-26T00:00:00Z", children: [],
  };
  const card = (onRequestEdit?: (id: string) => void) => render(
    <TaskCard
      task={task} today="2026-12-26" expanded={false} onToggleExpand={noop} onToggleDone={noop} onOpenDetail={noop}
      swipe={{ onOpenChange: noop, onRequestDelete: noop, onRequestEdit }} swipeOpen
    />,
  );

  it("页面能编辑时才有，排在删除前面", () => {
    const html = card(noop);
    expect(html.indexOf('aria-label="编辑"')).toBeGreaterThan(-1);
    expect(html.indexOf('aria-label="编辑"')).toBeLessThan(html.indexOf('aria-label="删除"'));
    expect(card()).not.toContain('aria-label="编辑"');
  });
});

it("删除图标全应用同一个，线条画法、线宽 2", () => {
  const html = renderToStaticMarkup(<TrashIcon size={20} />);
  expect(html).toContain('stroke-width="2"');
  expect(html).toContain('stroke-linecap="round"');
  expect(html).not.toContain('fill="currentColor"');
  expect(renderToStaticMarkup(<dayIcons.Trash size={20} />)).toBe(html);
  expect(renderToStaticMarkup(<sheetIcons.TrashIcon size={20} />)).toBe(html);
  expect(renderToStaticMarkup(<modelIcons.Trash />)).toBe(html);
});
