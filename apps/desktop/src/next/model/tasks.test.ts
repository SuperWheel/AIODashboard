import { describe, expect, it } from "vitest";
import type { DayAgenda, EventState, Schedule, Tag, TodoView } from "../api/types";
import { dueAt as at, NO_SCHEDULE } from "./schedule";
import type { TaskItem } from "./types";
import {
  applyDeleted,
  applyDone,
  buildTodayTasks,
  childProgress,
  findTask,
  linkHost,
  openFirst,
  summarize,
  taskChips,
  toTaskItem,
  whenLabel,
} from "./tasks";

const today = "2026-12-26";
const created = "2026-12-24T12:30:00Z";


/** 只写 schedule 时，生效的就是它。 */
function view(id: string, fields: Partial<TodoView> = {}): TodoView {
  const schedule = fields.schedule ?? at(today);
  return {
    id, kind: "todo", title: id, notes: "备注", schedule, effective: schedule, effective_from: "self",
    location: "", color: null, reminders: [], event_state: null, remind_times: [], tag_id: null, parent_id: null, status: "open",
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
  it("附件数量缺省为零，时间用生效的那一份", () => {
    expect(toTaskItem(view("a", { link_count: 4, image_count: 1 })))
      .toMatchObject({ linkCount: 4, imageCount: 1 });
    expect(toTaskItem(view("a", { effective: at("2026-12-28") })).schedule).toEqual(at("2026-12-28"));
    expect(toTaskItem(view("a"))).toEqual({
      id: "a", title: "a", done: false, notes: "备注", schedule: at(today), completedDay: null, tag: null,
      createdAt: created, linkCount: 0, imageCount: 0, overdueDays: 0, children: [],
    });
  });

  it("标签按编号对上，已删除或没到的按没有标签处理", () => {
    const tag = (id: string, deleted: string | null = null): Tag => ({
      id, name: `名${id}`, color: "#4C97D8", sort_order: 0,
      created_at: created, updated_at: created, deleted_at: deleted,
    });
    const tags = [tag("t1"), tag("t2", created)];
    expect(toTaskItem(view("a", { tag_id: "t1" }), tags).tag)
      .toEqual({ id: "t1", name: "名t1", color: "#4C97D8" });
    expect(toTaskItem(view("a", { tag_id: "t2" }), tags).tag).toBeNull();
    expect(toTaskItem(view("a", { tag_id: "t3" }), tags).tag).toBeNull();
    expect(toTaskItem(view("p", { children: [view("c", { tag_id: "t1" })] }), tags).children[0].tag?.id)
      .toBe("t1");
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

/** 日程的一行；state 是后端给的状态 */
const event = (id: string, state: EventState, fields: Partial<TodoView> = {}) => view(id, {
  kind: "event", color: "#087F5B", event_state: state,
  schedule: { start: { day: today, time: "09:00" }, end: { day: today, time: "10:00" }, all_day: false }, ...fields,
});

describe("日程", () => {
  it("只有日程带状态和颜色，没有完成状态", () => {
    expect(toTaskItem(event("e", "ongoing"))).toMatchObject({ done: false, event: { state: "ongoing", color: "#087F5B" } });
    expect(toTaskItem(view("a"))).not.toHaveProperty("event");
  });

  it("今天 2 个已结束、1 个没开始，3 件待办做完 1 件：还剩 3 件，做完 3 件", () => {
    const tasks = buildTodayTasks(agenda({ planned: [
      event("站会", "ended"), event("周会", "ended"), event("聚餐", "upcoming"),
      view("a"), view("b"), view("c", { status: "done" }),
    ] }));
    expect(summarize(tasks)).toEqual({ total: 6, done: 3, remaining: 3 });
    // 首页「今天」里，已结束的日程和做完的待办一起排后面
    expect(ids(tasks)).toEqual(["聚餐", "a", "b", "站会", "周会", "c"]);
  });

  it("正在进行的算还剩", () => {
    expect(summarize([toTaskItem(event("e", "ongoing"))])).toEqual({ total: 1, done: 0, remaining: 1 });
  });

  it("不能打勾", () => {
    const tasks = [toTaskItem(event("e", "upcoming")), task()];
    expect(applyDone(tasks, "e", true)).toBe(tasks);
    expect(applyDone(tasks, "a", true)[1].done).toBe(true);
  });
});

it("今天过了到期钟点：算逾期，不算延期；勾掉后就不算了", () => {
  const late = toTaskItem(view("a", { schedule: at(today, "09:00"), is_overdue: true, overdue_days: 0 }));
  expect(late).toMatchObject({ overdue: true, overdueDays: 0 });
  expect(applyDone([late], "a", true)[0].overdue).toBeUndefined();
  expect(toTaskItem(view("b", { is_overdue: true, status: "done" })).overdue).toBeUndefined();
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

  it("父任务出现在后面时仍去掉独立子卡", () => {
    const child = view("c", { parent_id: "p" });
    const tasks = buildTodayTasks(agenda({
      carried: [child], planned: [view("p", { children: [child] })],
    }));
    expect(ids(tasks)).toEqual(["p"]);
    expect(ids(tasks[0].children)).toEqual(["c"]);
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
    view(id, { parent_id: "p", ...fields });
  const parent = (children: TodoView[]) => view("p", {
    schedule: at("2026-12-30", "20:00"), children,
  });

  it("排在今天之后、早先完成的之前，写明父任务的日期", () => {
    const tasks = buildTodayTasks(agenda({
      planned: [view("a")], child_due: [parent([child("c")])],
      completed_earlier: [view("z", { status: "done" })],
    }));
    expect(ids(tasks)).toEqual(["a", "p", "z"]);
    expect(taskChips(tasks[1], today)[0].text).toBe("12月30日 周三 20:00");
  });

  it("只看今天到期的子任务，都做完就计入完成，勾选后立即变化", () => {
    const tasks = buildTodayTasks(agenda({ child_due: [parent([
      child("today"),
      child("late", { schedule: at("2026-12-24"), is_overdue: true }),
      child("caught", { schedule: at("2026-12-24"), status: "done", completed_day: today }),
      child("future", { schedule: at("2026-12-29") }),
      child("follows", { schedule: NO_SCHEDULE, effective: at("2026-12-30", "20:00") }),
    ])] }));
    expect(tasks[0].dueToday).toEqual(["today", "late", "caught"]);
    expect(summarize(tasks)).toEqual({ total: 1, done: 0, remaining: 1 });
    const after = applyDone(applyDone(tasks, "today", true), "late", true);
    expect(after[0].done).toBe(false);
    expect(summarize(after)).toEqual({ total: 1, done: 1, remaining: 0 });
  });
});

describe("子任务自己的日期", () => {
  it("只有自己日期的子任务算今天到期，跨天的按包含当天算", () => {
    const child = (id: string, schedule: Schedule, fields: Partial<TodoView> = {}) =>
      view(id, { parent_id: "p", schedule, ...fields });
    const tasks = buildTodayTasks(agenda({ child_due: [view("p", {
      schedule: NO_SCHEDULE,
      children: [
        child("follows", NO_SCHEDULE),
        child("spans", {
          start: { day: "2026-12-25", time: null },
          end: { day: "2026-12-28", time: null }, all_day: true,
        }),
        child("later", at("2026-12-29")),
      ],
    })] }));
    expect(tasks[0].dueToday).toEqual(["spans"]);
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

describe("查找和删除", () => {
  const child = task({ id: "c" });
  const parent = task({ id: "p", children: [child, task({ id: "d" })] });
  const other = task({ id: "b" });

  it("按编号找到父任务或子任务", () => {
    expect(findTask([parent, other], "b")).toBe(other);
    expect(findTask([parent, other], "c")).toBe(child);
    expect(findTask([parent], "x")).toBeNull();
  });

  it("删掉一条或几条，没动到的复用原对象", () => {
    const tasks = [parent, other];
    expect(applyDeleted(tasks, new Set())).toBe(tasks);
    expect(ids(applyDeleted(tasks, new Set(["p"])))).toEqual(["b"]);
    const next = applyDeleted(tasks, new Set(["c"]));
    expect(ids(next[0].children)).toEqual(["d"]);
    expect(next[1]).toBe(other);
  });
});

describe("卡片与详情文字", () => {
  const tag = { id: "t", name: "学习", color: "#4C97D8" };

  it("胶囊顺序固定：时间、标签、链接、图片", () => {
    expect(taskChips(task({ schedule: at(today, "20:00"), tag, linkCount: 1, imageCount: 2 }), today)).toEqual([
      { kind: "time", text: "20:00" }, { kind: "tag", text: "学习", color: "#4C97D8" },
      { kind: "meta", text: "链接 1" }, { kind: "meta", text: "图片 2" },
    ]);
  });

  it("延期只写天数，也排在最前", () => {
    const late = task({ schedule: at("2026-12-24", "20:00"), overdueDays: 2, tag, linkCount: 1 });
    expect(taskChips(late, today).map((c) => c.text)).toEqual(["延期 2 天", "学习", "链接 1"]);
    expect(taskChips(late, today, { hideTag: true }).map((c) => c.text)).toEqual(["延期 2 天", "链接 1"]);
  });

  it("没有内容就没有胶囊", () => {
    expect(taskChips(task(), today)).toEqual([]);
  });

  it("已完成列表写完成那天，刚勾选的算今天", () => {
    const done = task({ schedule: at("2026-12-20", "09:00"), done: true, completedDay: "2026-12-25" });
    expect(taskChips(done, today, { dayLabel: "completed" })[0].text).toBe("昨天");
    expect(taskChips({ ...done, completedDay: null }, today, { dayLabel: "completed" })[0].text).toBe("今天");
  });

  it("详情写相对日期，延期写原计划日期且省略时间，没有日期时为空", () => {
    const when = (schedule: Schedule, overdueDays = 0) => whenLabel(task({ schedule, overdueDays }), today);
    expect(when(at(today, "20:00"))).toBe("今天 20:00");
    expect(when(at("2026-12-27", "09:00"))).toBe("明天 09:00");
    expect(when(at("2026-12-25"))).toBe("昨天");
    expect(when(at("2026-12-24"))).toBe("12月24日");
    expect(when(at("2026-12-24", "10:00"), 2)).toBe("12月24日 · 延期 2 天");
    expect(when({ start: null, end: null, all_day: false })).toBe("");
  });

  it("提取主机名，去掉 www. 并保留无法解析的原串", () => {
    expect(linkHost("https://www.example.com:8000/path?q=1")).toBe("example.com");
    expect(linkHost("https://sub.example.com")).toBe("sub.example.com");
    expect(linkHost("not a url")).toBe("not a url");
  });
});
