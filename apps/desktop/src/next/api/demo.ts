import type { TodoSource } from "./source";
import type {
  CreateTodoParams,
  DayAgenda,
  DayCounts,
  Todo,
  TodoAttachment,
  TodoPendingFields,
  TodoView,
} from "./types";

const levels = [
  "1020100", "1010002", "0024104", "0310002", "0221100",
  "0211210", "2202122", "1401201", "0222301", "2213411",
  "0224300", "2010002", "0113011", "3331103", "4001111",
  "1011242", "1220323", "3110200", "0212121", "113222",
].join("");

// 逻辑日按 UTC 零点计算，避免夏令时让相邻日期相差不足或超过一天。
const dayMs = 86_400_000;

function shift(day: string, offset: number): string {
  return new Date(Date.parse(day) + offset * dayMs).toISOString().slice(0, 10);
}

function localNoon(day: string): string {
  return new Date(`${day}T12:00:00`).toISOString();
}

function historyCounts(today: string) {
  const counts = new Map<string, number>();
  let bonuses = 4;
  for (let i = 0; i < levels.length; i++) {
    const level = Number(levels[i]);
    let count = [0, 1, 3, 5, 7][level];
    if (level === 4 && bonuses > 0) {
      count++;
      bonuses--;
    }
    const day = shift(today, i + 1 - levels.length);
    counts.set(day, day === today ? 4 : count);
  }
  return counts;
}

type DemoTodo = Todo & Pick<TodoPendingFields, "parent_id" | "time">;

export function createDemoSource(today: string): TodoSource {
  const counts = historyCounts(today);
  const now = localNoon(today);
  const todos: DemoTodo[] = [];
  const attachments: TodoAttachment[] = [];

  function findTodo(id: string) {
    const todo = todos.find((item) => item.id === id);
    if (!todo) throw new Error("待办不存在");
    return todo;
  }

  function findAttachment(id: string) {
    const attachment = attachments.find((item) => item.id === id && !item.deleted_at);
    if (!attachment) throw new Error("附件不存在");
    return attachment;
  }

  function addAttachment(id: string, url: string | null, title?: string) {
    const index = attachments.length;
    const attachment: TodoAttachment = {
      id: `attachment-${index}`,
      todo_id: id,
      kind: url === null ? "image" : "link",
      url,
      title: title ?? null,
      blob_sha256: url === null ? index.toString(16).padStart(64, "0") : null,
      mime: url === null ? "image/png" : null,
      size_bytes: null,
      width: null,
      height: null,
      sort_order: index,
      created_at: now,
      deleted_at: null,
    };
    attachments.push(attachment);
    return { ...attachment };
  }

  function add(
    { title, notes, plannedDay, links }: CreateTodoParams,
    options: { parentId?: string; time?: string; done?: boolean; createdAt?: string } = {},
  ) {
    const todo: DemoTodo = {
      id: `todo-${todos.length}`,
      title,
      notes: notes ?? "",
      planned_day: plannedDay ?? today,
      time: options.time ? { kind: "at", value: options.time } : null,
      parent_id: options.parentId ?? null,
      status: options.done ? "done" : "open",
      completed_at: options.done ? now : null,
      completed_day: options.done ? today : null,
      sort_order: todos.length,
      created_at: options.createdAt ?? now,
      updated_at: now,
      deleted_at: null,
    };
    todos.push(todo);
    links?.forEach((url) => addAttachment(todo.id, url));
    return { ...todo };
  }

  const earlier = shift(today, -2);
  const createdAt = localNoon(earlier);
  const url = "https://example.com/";
  const mail = add(
    { title: "回复导师邮件，确认开题时间", plannedDay: earlier, links: [url] },
    { createdAt },
  );
  const child = { parentId: mail.id, createdAt };
  add({ title: "发出邮件，等回复", plannedDay: earlier }, child);
  for (const title of ["查导师这周的空档", "写好邮件草稿", "附上开题报告初稿"]) {
    add({ title, plannedDay: earlier }, { ...child, done: true });
  }

  const cpa = add(
    {
      title: "CPA 财管：第 6 章习题 30 道",
      notes: "做完对一遍答案，错题抄到错题本，重点看资本成本那几道。",
    },
    { time: "20:00", createdAt },
  );
  addAttachment(cpa.id, url, "第 6 章 资本成本 · 习题讲解");
  addAttachment(cpa.id, null, "习题 第 42 页");
  addAttachment(cpa.id, null, "错题本 12月20日");
  add({ title: "把评测结果整理成一页结论" }, { time: "16:30" });
  add({ title: "预约周五的体检" }, { done: true });
  add({ title: "给妈妈回电话" }, { done: true });
  add({ title: "晨跑 3 公里" }, { time: "07:00", done: true });
  add({ title: "提交报销单", links: [url] }, { done: true });

  // 每次查询重建父子视图，避免组件改动或完成状态切换留下旧的延期标记。
  function view(todo: DemoTodo): TodoView {
    const overdue = todo.status === "open" && todo.planned_day < today;
    const result: TodoView = {
      ...todo,
      time: todo.time && { ...todo.time },
      is_overdue: overdue,
      overdue_days: overdue ? (Date.parse(today) - Date.parse(todo.planned_day)) / dayMs : 0,
      carried_forward: false,
    };
    if (!todo.parent_id) {
      result.children = todos
        .filter((item) => item.parent_id === todo.id && !item.deleted_at)
        .sort((a, b) => a.sort_order - b.sort_order)
        .map(view);
    }
    return result;
  }

  return {
    async dayAgenda(day) {
      const agenda: DayAgenda = {
        day, planned: [], carried: [], completed_earlier: [], child_due: [], done_count: 0, total_count: 0,
      };
      const roots = todos.filter((item) => !item.parent_id && !item.deleted_at);
      roots.sort((a, b) =>
        Number(a.status === "done") - Number(b.status === "done") || a.sort_order - b.sort_order,
      );
      for (const todo of roots) {
        if (todo.planned_day === day) {
          const item = view(todo);
          item.carried_forward = day < today && item.is_overdue;
          agenda.planned.push(item);
        } else if (todo.planned_day < day && day === today && todo.status === "open") {
          agenda.carried.push(view(todo));
        } else if (todo.planned_day < day && day <= today && todo.completed_day === day) {
          agenda.completed_earlier.push(view(todo));
        }
      }
      agenda.carried.sort((a, b) => a.planned_day.localeCompare(b.planned_day));
      const all = [...agenda.planned, ...agenda.carried, ...agenda.completed_earlier];
      agenda.total_count = all.length;
      agenda.done_count = all.filter((item) => item.status === "done").length;
      return agenda;
    },
    async monthSummary(month) {
      const result: DayCounts[] = [];
      for (let day = `${month}-01`; day.startsWith(`${month}-`); day = shift(day, 1)) {
        const count = counts.get(day) ?? 0;
        result.push({ day, planned_count: count, done_count: count, open_count: 0, carried_count: 0 });
      }
      return result;
    },
    async heatmap() {
      const days = [...counts].map(([day, done_count]) => ({ day, done_count }));
      return {
        from: days[0].day,
        to: today,
        days,
        total_done: days.reduce((sum, d) => sum + d.done_count, 0),
        streak_days: 0,
      };
    },
    async show(id) {
      return {
        ...view(findTodo(id)),
        attachments: attachments
          .filter((item) => item.todo_id === id && !item.deleted_at)
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((item) => ({ ...item })),
      };
    },
    create: async (params) => add(params),
    createBatch: async (items) => items.map((params) => add(params)),
    async edit(id, { title, notes, sortOrder }) {
      const todo = findTodo(id);
      if (title !== undefined) todo.title = title;
      if (notes !== undefined) todo.notes = notes;
      if (sortOrder !== undefined) todo.sort_order = sortOrder;
      return { ...todo };
    },
    async setDone(id, done) {
      const todo = findTodo(id);
      todo.status = done ? "done" : "open";
      todo.completed_at = done ? now : null;
      todo.completed_day = done ? today : null;
      return { ...todo };
    },
    async move(id, day) {
      const todo = findTodo(id);
      todo.planned_day = day;
      return { ...todo };
    },
    async setDeleted(id, deleted) {
      const todo = findTodo(id);
      todo.deleted_at = deleted ? now : null;
      return { ...todo };
    },
    async attachLink(id, url, title) {
      return addAttachment(findTodo(id).id, url, title);
    },
    async detach(id) {
      const item = findAttachment(id);
      item.deleted_at = now;
      return { ...item };
    },
    async reorderAttachment(id, sortOrder) {
      const item = findAttachment(id);
      item.sort_order = sortOrder;
      return { ...item };
    },
    async attachImage() {
      throw new Error("示例数据不支持");
    },
    async readImage() {
      throw new Error("示例数据不支持");
    },
  };
}
