import { describe, expect, it } from "vitest";
import type { Tag } from "../api/types";
import { deleteQuestion } from "./deletion";
import { byTime, foldTasks, groupTodos, searchTasks, tagFilters, tagGroups } from "./groups";
import { dueAt, NO_SCHEDULE } from "./schedule";
import type { TaskEvent, TaskItem } from "./types";

const today = "2026-12-26";

function task(id: string, day: string | null = today, fields: Partial<TaskItem> = {}, time: string | null = null): TaskItem {
  return {
    id, title: id, notes: "", done: false,
    schedule: day ? dueAt(day, time) : NO_SCHEDULE,
    completedDay: null, tag: null, overdueDays: 0, linkCount: 0, imageCount: 0, createdAt: "", children: [],
    ...fields,
  };
}
function event(id: string, from: string, to: string, state: TaskEvent["state"] = "upcoming"): TaskItem {
  const side = (text: string) => ({ day: text.slice(0, 10), time: text.slice(11) || null });
  return task(id, today, {
    event: { state, color: "#4C97D8" }, schedule: { start: side(from), end: side(to), all_day: from.length === 10 },
  });
}
const done = (completedDay: string | null) => ({ done: true, completedDay });
const tagged = (id: string) => ({ tag: { id, name: id, color: "#000000" } });
const ids = (tasks: TaskItem[]) => tasks.map((t) => t.id);

describe("总览只放 5 条", () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => task(`${i}`));
  it("不到 6 条时不折叠", () => {
    expect(foldTasks(list(5))).toMatchObject({ peek: null, hidden: 0 });
    expect(foldTasks([])).toEqual({ shown: [], peek: null, hidden: 0 });
  });
  it("第 6 条露半截，数字包含它", () => {
    const fold = foldTasks(list(7));
    expect(fold.shown).toHaveLength(5);
    expect(fold.peek?.id).toBe("5");
    expect(fold.hidden).toBe(2);
    expect(foldTasks(list(6)).hidden).toBe(1);
  });
});

describe("待办页分组", () => {
  it("未完成按时间排，已完成保持原顺序", () => {
    expect(ids(byTime([
      task("晚", today, {}, "20:00"), task("完2", today, done(today), "09:00"),
      task("早", today, {}, "16:30"), task("完1", today, done(today), "07:00"),
    ]))).toEqual(["早", "晚", "完2", "完1"]);
  });

  it("延期、今天、接下来、没有日期", () => {
    const groups = groupTodos([
      task("无"), task("延", "2026-12-24", { overdueDays: 2 }), task("后", "2026-12-30"), task("明", "2026-12-27"),
      task("空", null), task("今完", today, done(today)),
    ], today);
    expect(ids(groups.late)).toEqual(["延"]);
    expect(ids(groups.today)).toEqual(["无", "今完"]);
    expect(ids(groups.next)).toEqual(["明", "后"]);
    expect(ids(groups.undated)).toEqual(["空"]);
  });

  it("做完的归到今天，以前做完的不列", () => {
    const groups = groupTodos([
      task("补做", "2026-12-24", done(today)), task("空完", null, done(today)), task("刚勾", null, done(null)),
      task("昨完", "2026-12-25", done("2026-12-25")), task("提前", "2026-12-30", done(today)),
    ], today);
    // 顺序来自输入，三条都已完成
    expect(ids(groups.today)).toEqual(["补做", "空完", "刚勾"]);
    expect(ids(groups.next)).toEqual(["提前"]);
    expect(groups.late).toEqual([]);
    expect(groups.undated).toEqual([]);
  });

  it("取消补做的完成后回到延期，不用等重新读取", () => {
    expect(ids(groupTodos([task("a", "2026-12-24")], today).late)).toEqual(["a"]);
  });

  it("跨天正在进行的、子任务今天到期的都算今天", () => {
    const trip = event("旅行", "2026-12-25", "2026-12-28", "ongoing");
    expect(ids(groupTodos([trip, task("父", "2026-12-30", { dueToday: ["c"] })], today).today))
      .toEqual(["旅行", "父"]);
  });
});

describe("日程和待办的顺序（023 U29）", () => {
  const list = [
    task("报告", today, {}, "08:00"), task("做完", today, done(today)), event("午会", `${today}T12:00`, `${today}T13:00`),
    event("早会", `${today}T09:00`, `${today}T09:30`, "ended"), event("夜班", "2026-12-25T22:00", `${today}T06:00`, "ended"),
    event("校庆", today, today, "ongoing"),
  ];

  it("日历那一份：日程在前，全天的最前，已结束的留在原位", () => {
    expect(ids(byTime(list, today))).toEqual(["夜班", "校庆", "早会", "午会", "报告", "做完"]);
  });

  it("首页那一份：已结束的和做完的一起沉到后面", () => {
    expect(ids(groupTodos(list, today).today)).toEqual(["校庆", "午会", "报告", "夜班", "早会", "做完"]);
  });

  it("延期组只收隔天的待办；今天过了钟点的留在今天，以前结束的日程不列", () => {
    const groups = groupTodos([
      task("过点", today, { overdue: true }, "09:00"), task("延", "2026-12-25", { overdue: true, overdueDays: 1 }),
      event("昨会", "2026-12-25T09:00", "2026-12-25T10:00", "ended"), event("明会", "2026-12-27T09:00", "2026-12-27T10:00"),
      task("明天的事", "2026-12-27", {}, "08:00"),
    ], today);
    expect(ids(groups.late)).toEqual(["延"]);
    expect(ids(groups.today)).toEqual(["过点"]);
    expect(ids(groups.next)).toEqual(["明会", "明天的事"]);
    expect(groups.undated).toEqual([]);
  });

  it("搜索里已结束的日程放在完成的一边", () => {
    const found = searchTasks([event("旧会", "2026-12-20", "2026-12-20", "ended"), event("新会", today, today, "ongoing")], "会", today);
    expect([ids(found.open), ids(found.done)]).toEqual([["新会"], ["旧会"]]);
  });
});

describe("标签", () => {
  const tasks = [
    task("空", null, tagged("s")), task("今", today, tagged("s"), "20:00"), task("延", "2026-12-24", tagged("s")),
    task("别", today, tagged("w")), task("无标签"),
    task("旧完", "2026-12-24", { ...tagged("s"), ...done("2026-12-24") }),
    task("新完", "2026-12-20", { ...tagged("s"), ...done("2026-12-25") }),
  ];
  it("选中后没完成的按时间，完成的从近到远", () => {
    const { open, done: finished } = tagGroups(tasks, "s", today);
    expect(ids(open)).toEqual(["延", "今", "空"]);
    expect(ids(finished)).toEqual(["新完", "旧完"]);
  });
  it("件数只算没完成的，删掉的标签不出现", () => {
    const tag = (id: string, deleted_at: string | null = null): Tag =>
      ({ id, name: id, color: "#000000", sort_order: 0, created_at: "", updated_at: "", deleted_at });
    const { all, tags } = tagFilters(tasks, [tag("s"), tag("w"), tag("x", "2026")]);
    expect(all).toBe(5);
    expect(tags.map((t) => [t.tag.id, t.open])).toEqual([["s", 3], ["w", 1]]);
  });
});

it("删除前的问句写明几条和几个子任务", () => {
  const parent = task("p", today, { children: [task("a"), task("b")] });
  expect(deleteQuestion([task("x")])).toBe("删除这条待办？");
  expect(deleteQuestion([parent])).toBe("删除这条待办和 2 个子任务？");
  expect(deleteQuestion([task("x"), task("y")])).toBe("删除 2 条待办？");
  expect(deleteQuestion([parent, task("y")])).toBe("删除 2 条待办和 2 个子任务？");
});

it("按字找：标题和子任务都算，不分大小写，完成的分开", () => {
  const list = [task("交 PPT"), task("开会", today, { children: [task("改ppt")] }), task("ppt 初稿", today, done(today)), task("买菜")];
  const found = searchTasks(list, "PPT", today);
  expect(ids(found.open)).toEqual(["交 PPT", "开会"]);
  expect(ids(found.done)).toEqual(["ppt 初稿"]);
});
