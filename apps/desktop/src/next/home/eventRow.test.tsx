import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { EventState } from "../api/types";
import { dueAt } from "../model/schedule";
import { summarize } from "../model/tasks";
import type { TaskItem } from "../model/types";
import { MotionRoot } from "../motion";
import Hero from "./Hero";
import TaskCard from "./TaskCard";
import TaskDetailDialog from "./TaskDetailDialog";
import TodayCard from "./TodayCard";

// 静态渲染只核对结构，不执行浏览器布局副作用。
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const today = "2026-12-29";
const noop = () => {};
const study = { id: "t", name: "学习", color: "#4C97D8" };

function todo(title: string, fields: Partial<TaskItem> = {}): TaskItem {
  return {
    id: title, title, notes: "", done: false, schedule: dueAt(today, "15:00"), completedDay: null, tag: null,
    overdueDays: 0, linkCount: 0, imageCount: 0, createdAt: "2026-12-26T00:00:00Z", children: [], ...fields,
  };
}
function event(title: string, state: EventState, fields: Partial<TaskItem> = {}): TaskItem {
  return todo(title, {
    event: { state, color: "#C08424" },
    schedule: { start: { day: today, time: "09:30" }, end: { day: today, time: "10:30" }, all_day: false },
    ...fields,
  });
}

const render = (node: ReactElement) => renderToStaticMarkup(<MotionRoot>{node}</MotionRoot>);
const card = (task: TaskItem) => render(
  <TaskCard task={task} today={today} expanded={false} onToggleExpand={noop} onToggleDone={noop} onOpenDetail={noop} />,
);
/** 去掉标签，只留看得见的字，一枚胶囊一段 */
const texts = (html: string) => html.replace(/<[^>]+>/g, "\n").split("\n").filter(Boolean);

describe("K4.1 首页的日程行", () => {
  it("行首是 24px 的日历图标，取日程自己的颜色，不跟标签色；没有勾选框", () => {
    const html = card(event("组会", "upcoming", { tag: study }));
    expect(html).toMatch(/role="img" aria-label="日程"[^>]*style="color:#C08424"[^>]*><svg[^>]*width="24"/);
    expect(html).not.toContain('role="checkbox"');
    expect(html).not.toContain("完成：");
    expect(card(todo("交报告"))).toContain('role="checkbox"');
    expect(card(todo("交报告"))).not.toContain('aria-label="日程"');
  });

  it("胶囊顺序：时间、状态、重复、标签、地点", () => {
    const task = event("组会", "ongoing", {
      tag: study, location: "行政楼 302", repeat: { unit: "weekly", interval: 1, weekdays: [] }, linkCount: 1,
    });
    expect(texts(card(task))).toEqual(["组会", "09:30–10:30", "进行中", "每周", "学习", "行政楼 302", "链接 1"]);
  });

  it("进行中是主题色带圆点；没开始的没有状态胶囊", () => {
    expect(card(event("组会", "ongoing"))).toMatch(/text-\[var\(--aci\)\][^>]*><span[^>]*bg-\[var\(--ac\)\][^>]*><\/span>进行中/);
    expect(texts(card(event("组会", "upcoming")))).toEqual(["组会", "09:30–10:30"]);
  });

  it("全天的写「全天」，当天不写「进行中」，过完了写「已结束」", () => {
    const all_day = { start: { day: today, time: null }, end: { day: today, time: null }, all_day: true };
    expect(texts(card(event("校庆", "ongoing", { schedule: all_day })))).toEqual(["校庆", "全天"]);
    expect(texts(card(event("校庆", "ended", { schedule: all_day })))).toEqual(["校庆", "全天", "已结束"]);
  });

  it("已结束的整行变灰：标题、图标、底色、胶囊", () => {
    const html = card(event("站会", "ended"));
    expect(texts(html)).toEqual(["站会", "09:30–10:30", "已结束"]);
    expect(html).toContain('data-done="true"');
    expect(html).toMatch(/text-\[var\(--nx-ink-done\)\][^>]*>站会/);
    expect(html).toMatch(/aria-label="日程" class="[^"]*opacity-45/);
    expect(html).toContain("background-color:rgb(255 255 255 / 0.5)");
    expect(html.match(/text-\[var\(--nx-ink-done-2\)\]/g)).toHaveLength(2);
    const live = card(event("站会", "ongoing"));
    expect(live).toContain('data-done="false"');
    expect(live).not.toContain("opacity-45");
    expect(live).toContain("background-color:white");
  });

  it("「还剩」和徽标：2 个已结束、1 个没开始、3 件待办做完 1 件 → 剩 3 件、做完 3 件、3/6", () => {
    const tasks = [
      event("聚餐", "upcoming"), todo("a"), todo("b"), event("站会", "ended"), event("周会", "ended"), todo("c", { done: true }),
    ];
    const summary = summarize(tasks);
    const hero = render(<Hero now={new Date(2026, 11, 29, 10)} summary={summary} heatmap={{ cells: [], total: 0, streak: 0 }} />);
    expect(texts(hero).join("")).toContain("今天还剩 3 件事，已经做完 3 件");
    const list = render(
      <TodayCard tasks={tasks} today={today} summary={summary} failed={false} onRetry={noop} onOpenTodo={noop}
        onToggleDone={noop} onOpenDetail={noop} swipeOpenId={null}
        swipe={{ onOpenChange: noop, onRequestDelete: noop }} />,
    );
    expect(list).toContain('aria-label="已完成 3 件，共 6 件"');
    // 三件待办才有勾选框
    expect(list.match(/role="checkbox"/g)).toHaveLength(3);
  });

  it("详情：图标代替勾选框，写出状态和地点", () => {
    const detail = (task: TaskItem) => renderToStaticMarkup(
      <TaskDetailDialog task={task} today={today} loadDetail={() => new Promise(noop)} loadImage={() => new Promise(noop)}
        onToggleDone={noop} onClose={noop} />,
    );
    const html = detail(event("组会", "ongoing", { location: "行政楼 302" }));
    expect(html).toContain('aria-label="日程"');
    expect(html).not.toContain('role="checkbox"');
    expect(texts(html)).toEqual(expect.arrayContaining(["今天 09:30–10:30", "进行中", "行政楼 302"]));
    expect(texts(detail(event("组会", "ended")))).toContain("已结束");
    expect(detail(todo("交报告"))).toContain('role="checkbox"');
    expect(texts(detail(todo("交报告", { overdue: true })))).toContain("今天 15:00 · 已逾期");
  });
});

describe("K4.2 首页的待办行", () => {
  const redBox = "border-color:var(--nx-late-box)";

  it("今天过了钟点：时间胶囊标红写「已逾期」，勾选框描红", () => {
    const html = card(todo("交报告", { overdue: true, tag: study }));
    expect(texts(html)).toEqual(["交报告", "已逾期", "学习"]);
    expect(html).toMatch(/text-\[var\(--nx-late\)\][^>]*>已逾期/);
    expect(html).toContain(redBox);
  });

  it("隔天的写「延期 N 天」；没到点的只写钟点，不描红", () => {
    const late = card(todo("交报告", { schedule: dueAt("2026-12-27"), overdue: true, overdueDays: 2 }));
    expect(texts(late)).toEqual(["交报告", "延期 2 天"]);
    expect(late).toContain(redBox);
    const open = card(todo("交报告"));
    expect(texts(open)).toEqual(["交报告", "15:00"]);
    expect(open).not.toContain(redBox);
  });

  it("待办的重复仍写在时间后面，地点不写成胶囊", () => {
    const task = todo("晨跑", { repeat: { unit: "daily", interval: 1, weekdays: [] }, location: "操场" });
    expect(texts(card(task))).toEqual(["晨跑", "15:00 · 每天"]);
  });
});
