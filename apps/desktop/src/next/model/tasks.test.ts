import { describe, expect, it } from "vitest";
import type { DayAgenda, TodoAttachment, TodoView } from "../api/types";
import type { TaskItem } from "./types";
import {
  applyDone,
  buildTodayTasks,
  childProgress,
  countAttachments,
  linkHost,
  openFirst,
  subtitleParts,
  summarize,
  toTaskItem,
  whenLabel,
} from "./tasks";

const today = "2026-12-26";
const created = "2026-12-24T12:30:00Z";

function view(id: string, fields: Partial<TodoView> = {}): TodoView {
  return {
    id, title: id, notes: "备注", planned_day: today, status: "open",
    completed_at: null, completed_day: null, sort_order: 0,
    created_at: created, updated_at: created, deleted_at: null,
    is_overdue: false, overdue_days: 0, carried_forward: false,
    ...fields,
  };
}

function agenda(fields: Partial<DayAgenda>): DayAgenda {
  return { day: today, carried: [], planned: [], completed_earlier: [], child_due: [],
    done_count: 0, total_count: 0, ...fields };
}

function task(fields: Partial<TaskItem> = {}): TaskItem {
  return { ...toTaskItem(view("a")), ...fields };
}

const ids = (tasks: TaskItem[]) => tasks.map((item) => item.id);

describe("线上字段映射", () => {
  it("分别统计有效链接和图片", () => {
    const link: TodoAttachment = {
      id: "1", todo_id: "a", kind: "link", url: "https://example.org", title: null,
      blob_sha256: null, mime: null, size_bytes: null, width: null, height: null,
      sort_order: 0, created_at: created, deleted_at: null,
    };
    expect(countAttachments([
      link,
      { ...link, id: "2", kind: "image" },
      { ...link, id: "3", kind: "image" },
      { ...link, id: "4", deleted_at: created },
      { ...link, id: "5", kind: "image", deleted_at: created },
    ])).toEqual({ links: 1, images: 2 });
  });

  it("数量优先使用实查结果，包含零值，再回退到线上字段和零", () => {
    const item = view("a", { link_count: 4, image_count: 1 });
    expect(toTaskItem(item, { links: 0, images: 2 })).toMatchObject({ linkCount: 0, imageCount: 2 });
    expect(toTaskItem(item)).toMatchObject({ linkCount: 4, imageCount: 1 });
    expect(toTaskItem(view("a"))).toEqual({
      id: "a", title: "a", day: today, done: false, notes: "备注", time: null,
      createdAt: created, linkCount: 0, imageCount: 0, overdueDays: 0, children: [],
    });
  });

  it.each([
    ["00:00", "00:00"], ["23:59:59", "23:59"], ["01:02:03", "01:02"],
    ["24:00", null], ["23:60", null], ["12:30:60", null], ["9:03", null],
    ["09:3", null], ["08:00:1", null], ["12:00Z", null], [" 12:00", null],
  ])("校验计划时间 %s", (input, expected) => {
    expect(toTaskItem(view("a", { time: { kind: "at", value: input } })).time).toBe(expected);
  });

  it.each([
    [{ kind: "at", value: "20:00:30" }, "20:00"],
    [{ kind: "before", value: "15:00" }, "15:00 前"],
    [{ kind: "before", value: "24:01" }, null],
    [{ kind: "period", value: "morning" }, "上午"],
    [{ kind: "period", value: "afternoon" }, "下午"],
    [{ kind: "period", value: "evening" }, "晚上"],
  ] as const)("三种时间写法 %j", (time, expected) => {
    expect(toTaskItem(view("a", { time })).time).toBe(expected);
  });

  it("只有未完成且已延期才显示延期天数", () => {
    const late = view("a", { is_overdue: true, overdue_days: 2 });
    expect(toTaskItem(late).overdueDays).toBe(2);
    expect(toTaskItem({ ...late, status: "done" }).overdueDays).toBe(0);
    expect(toTaskItem({ ...late, is_overdue: false }).overdueDays).toBe(0);
  });

  it("仅保留一级未删除子任务，完成项排后", () => {
    const parent = toTaskItem(view("p", { children: [
      view("b", { status: "done" }),
      view("gone", { deleted_at: created }),
      view("a", { children: [view("grandchild")] }),
    ] }));
    expect(ids(parent.children)).toEqual(["a", "b"]);
    expect(parent.children[0].children).toEqual([]);
    expect(childProgress(parent)).toEqual({ done: 1, total: 2 });
    expect(summarize([parent, task({ done: true })])).toEqual({ total: 2, done: 1, remaining: 1 });
  });
});

describe("今日任务", () => {
  it("稳定分组且保持输入不变", () => {
    const items = [true, false, true, false].map((done, index) => ({ done, index }));
    expect(openFirst(items).map((item) => item.index)).toEqual([1, 3, 0, 2]);
    expect(items.map((item) => item.index)).toEqual([0, 1, 2, 3]);
  });

  it("按三组顺序保留同一 id 首次出现的内容，再整体分组", () => {
    const tasks = buildTodayTasks(agenda({
      carried: [view("a", { status: "done" }), view("b")],
      planned: [view("b", { title: "重复" }), view("c"), view("d", { status: "done" })],
      completed_earlier: [view("a"), view("e", { status: "done" })],
    }));
    expect(ids(tasks)).toEqual(["b", "c", "a", "d", "e"]);
    expect(tasks[0].title).toBe("b");
  });

  it("父任务出现在后面时仍去掉独立子卡，父子分别按 id 查附件", () => {
    const child = view("c", { parent_id: "p" });
    const tasks = buildTodayTasks(agenda({
      carried: [child], planned: [view("p", { children: [child] })],
    }), new Map([
      ["p", { links: 1, images: 0 }],
      ["c", { links: 0, images: 2 }],
    ]));
    expect(ids(tasks)).toEqual(["p"]);
    expect(tasks[0].linkCount).toBe(1);
    expect(ids(tasks[0].children)).toEqual(["c"]);
    expect(tasks[0].children[0].imageCount).toBe(2);
  });

  it("父任务缺席或没有 children 字段时保留独立卡", () => {
    const tasks = buildTodayTasks(agenda({
      planned: [view("p"), view("a", { parent_id: "p" }), view("b", { parent_id: "absent" })],
    }));
    expect(ids(tasks)).toEqual(["p", "a", "b"]);
  });

  it("父任务有空数组时把同列表子任务留在父卡内", () => {
    const tasks = buildTodayTasks(agenda({
      planned: [view("p", { children: [] }), view("a", { parent_id: "p" })],
    }));
    expect(ids(tasks)).toEqual(["p"]);
    expect(ids(tasks[0].children)).toEqual(["a"]);
  });
});

describe("子任务今天到期的父任务", () => {
  const child = (id: string, fields: Partial<TodoView> = {}) =>
    view(id, { parent_id: "p", day_inherited: false, ...fields });
  const parent = (children: TodoView[]) => view("p", {
    planned_day: "2026-12-30", time: { kind: "at", value: "20:00" }, children,
  });

  it("排在今天之后、早先完成的之前，写明父任务的日期", () => {
    const tasks = buildTodayTasks(agenda({
      planned: [view("a")], child_due: [parent([child("c")])],
      completed_earlier: [view("z", { status: "done" })],
    }));
    expect(ids(tasks)).toEqual(["a", "p", "z"]);
    expect(subtitleParts(tasks[1])[0].text).toMatch(/30.*20:00$/);
  });

  it("只看今天到期的子任务，都做完就计入完成，勾选后立即变化", () => {
    const tasks = buildTodayTasks(agenda({ child_due: [parent([
      child("today"),
      child("late", { planned_day: "2026-12-24", is_overdue: true }),
      child("caught", { planned_day: "2026-12-24", status: "done", completed_day: today }),
      child("future", { planned_day: "2026-12-29" }),
      child("follows", { planned_day: "2026-12-30", day_inherited: true }),
    ])] }));
    expect(tasks[0].dueToday).toEqual(["today", "late", "caught"]);
    expect(summarize(tasks)).toEqual({ total: 1, done: 0, remaining: 1 });
    const after = applyDone(applyDone(tasks, "today", true), "late", true);
    expect(after[0].done).toBe(false);
    expect(summarize(after)).toEqual({ total: 1, done: 1, remaining: 0 });
  });
});

describe("乐观更新", () => {
  const child = task({ id: "c", overdueDays: 2 });
  const parent = task({ id: "p", children: [child, task({ id: "d" })], overdueDays: 3 });
  const other = task({ id: "b" });
  const tasks = [parent, other];

  it("完成子项后稳定重排，原数据和父项状态不变", () => {
    const next = applyDone(tasks, "c", true);
    expect(next).not.toBe(tasks);
    expect(next[0]).not.toBe(parent);
    expect(next[0]).toMatchObject({ done: false, overdueDays: 3 });
    expect(next[1]).toBe(other);
    expect(ids(next[0].children)).toEqual(["d", "c"]);
    expect(next[0].children[1]).toMatchObject({ done: true, overdueDays: 0 });
    expect(ids(parent.children)).toEqual(["c", "d"]);
    expect(child).toMatchObject({ done: false, overdueDays: 2 });
  });

  it("完成顶层任务后移到末尾，不联动子项", () => {
    const next = applyDone(tasks, "p", true);
    expect(ids(next)).toEqual(["b", "p"]);
    expect(next[1]).toMatchObject({ done: true, overdueDays: 0 });
    expect(next[1].children).toEqual(parent.children);
    expect(parent).toMatchObject({ done: false, overdueDays: 3 });
    expect(ids(tasks)).toEqual(["p", "b"]);
  });

  it("取消完成后上移，未命中时复用原数组", () => {
    const done = [task({ id: "a", done: true }), task({ id: "b", done: true })];
    expect(ids(applyDone(done, "b", false))).toEqual(["b", "a"]);
    expect(applyDone(tasks, "missing", true)).toBe(tasks);
  });
});

describe("卡片与详情文字", () => {
  it("时间在前，链接和图片依次排列", () => {
    expect(subtitleParts(task({ time: "20:00", linkCount: 1, imageCount: 2 }))).toEqual([
      { kind: "time", text: "20:00" }, { kind: "meta", text: "链接 1" }, { kind: "meta", text: "图片 2" },
    ]);
  });

  it("延期隐藏时间，放在附件后面", () => {
    expect(subtitleParts(task({ time: "20:00", overdueDays: 2, linkCount: 1 }))).toEqual([
      { kind: "meta", text: "链接 1" }, { kind: "overdue", text: "延期 2 天" },
    ]);
    expect(subtitleParts(task({ overdueDays: 1 }))).toEqual([{ kind: "overdue", text: "延期 1 天" }]);
  });

  it("不保留零数量或空白占位", () => {
    expect(subtitleParts(task())).toEqual([]);
    expect(subtitleParts(task({ imageCount: 1 }))).toEqual([{ kind: "meta", text: "图片 1" }]);
    expect(subtitleParts(task({ time: "00:00" }))).toEqual([{ kind: "time", text: "00:00" }]);
  });

  it("详情优先显示相对日期，延期显示原计划日期且省略时间", () => {
    expect(whenLabel(task({ time: "20:00" }), today)).toBe("今天 20:00");
    expect(whenLabel(task({ day: "2026-12-27", time: "09:00" }), today)).toBe("明天 09:00");
    expect(whenLabel(task({ day: "2026-12-25" }), today)).toBe("昨天");
    expect(whenLabel(task({ day: "2026-12-24" }), today)).toBe("12月24日");
    expect(whenLabel(task({ day: "2026-12-24", time: "10:00", overdueDays: 2 }), today))
      .toBe("12月24日 · 延期 2 天");
  });

  it("提取主机名，去掉 www. 并保留无法解析的原串", () => {
    expect(linkHost("https://www.example.com:8000/path?q=1")).toBe("example.com");
    expect(linkHost("https://sub.example.com")).toBe("sub.example.com");
    expect(linkHost("not a url")).toBe("not a url");
  });
});
