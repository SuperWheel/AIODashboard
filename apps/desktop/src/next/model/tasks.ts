import type { DayAgenda, Schedule, Tag, TodoView } from "../api/types";
import { formatShortDay } from "./day";
import {
  effectiveSchedule,
  firstDay,
  hasDay,
  lastDay,
  NO_SCHEDULE,
  relativeDay,
  scheduleText,
} from "./schedule";
import type { DayLabel, TaskChip, TaskItem } from "./types";

export function openFirst<T extends { done: boolean }>(items: T[]): T[] {
  return [...items].sort((a, b) => Number(a.done) - Number(b.done));
}

function mapSingle(view: TodoView, tags: readonly Tag[]): TaskItem {
  const done = view.status === "done";
  // 指向已删除或还没同步到的标签时，按没有标签处理
  const tag = view.tag_id
    ? tags.find((t) => t.id === view.tag_id && t.deleted_at === null)
    : undefined;
  return {
    id: view.id,
    title: view.title,
    notes: view.notes,
    done,
    schedule: effectiveSchedule(view),
    completedDay: done ? view.completed_day : null,
    tag: tag ? { id: tag.id, name: tag.name, color: tag.color } : null,
    overdueDays: !done && view.is_overdue ? view.overdue_days : 0,
    linkCount: view.link_count ?? 0,
    imageCount: view.image_count ?? 0,
    createdAt: view.created_at,
    children: [],
  };
}

export function toTaskItem(view: TodoView, tags: readonly Tag[] = []): TaskItem {
  return {
    ...mapSingle(view, tags),
    children: openFirst(
      (view.children ?? [])
        .filter((child) => child.deleted_at == null)
        .map((child) => mapSingle(child, tags)),
    ),
  };
}

/** 自己填的时间安排；跟随父任务的子任务没有自己的日期。 */
function ownSchedule(view: TodoView): Schedule {
  return view.schedule ?? (view.day_inherited ? NO_SCHEDULE : effectiveSchedule(view));
}

/** 今天到期的子任务，规则与 todo_view.rs 的 child_due_done 一致。 */
function dueToday(view: TodoView, today: string): string[] {
  return (view.children ?? [])
    .filter((child) => {
      const own = ownSchedule(child);
      const last = lastDay(own);
      return last !== null
        && (hasDay(own, today)
          || (last < today && (child.completed_day === today || child.is_overdue)));
    })
    .map((child) => child.id);
}

/** 把几次查询的结果合成卡片：同一条只留第一次出现的，子任务收进父任务。 */
export function buildTasks(views: TodoView[], tags: readonly Tag[] = []): TaskItem[] {
  const byId = new Map<string, TodoView>();
  for (const view of views) {
    if (view.deleted_at == null && !byId.has(view.id)) byId.set(view.id, view);
  }

  // 父卡可能排在子任务之后，且旧接口不一定返回 children。
  const cards: TodoView[] = [];
  const childrenByParent = new Map<string, Map<string, TodoView>>();
  for (const view of byId.values()) {
    const parent = view.parent_id ? byId.get(view.parent_id) : undefined;
    if (!Array.isArray(parent?.children)) {
      cards.push(view);
      continue;
    }
    // 父卡的列表可能不完整，保留日程中单独返回的子任务。
    let children = childrenByParent.get(parent.id);
    if (!children) {
      children = new Map(parent.children.map((child) => [child.id, child]));
      childrenByParent.set(parent.id, children);
    }
    if (!children.has(view.id)) children.set(view.id, view);
  }

  return openFirst(cards.map((card) => {
    const children = childrenByParent.get(card.id);
    return toTaskItem(children ? { ...card, children: [...children.values()] } : card, tags);
  }));
}

/** 今天的卡片。more 是待办页另外查到的条目（接下来、没有日期、最近完成的）。 */
export function buildTodayTasks(
  agenda: DayAgenda,
  tags: readonly Tag[] = [],
  more: TodoView[] = [],
): TaskItem[] {
  const due = new Map(agenda.child_due.map((view) => [view.id, dueToday(view, agenda.day)]));
  return buildTasks(
    [
      ...agenda.carried, ...agenda.planned, ...agenda.child_due, ...agenda.completed_earlier,
      ...more,
    ],
    tags,
  ).map((task) => (due.has(task.id) ? { ...task, dueToday: due.get(task.id) } : task));
}

/** 因子任务今天到期才出现的父任务：到期的子任务都做完，今天这件就算完成。 */
function doneToday(task: TaskItem): boolean {
  if (task.done || !task.dueToday?.length) return task.done;
  return task.children.every((c) => c.done || !task.dueToday!.includes(c.id));
}

export function summarize(tasks: TaskItem[]): { total: number; done: number; remaining: number } {
  const done = tasks.filter(doneToday).length;
  return { total: tasks.length, done, remaining: tasks.length - done };
}

export function childProgress(task: TaskItem): { done: number; total: number } {
  const { done, total } = summarize(task.children);
  return { done, total };
}

export function findTask(tasks: TaskItem[], id: string): TaskItem | null {
  for (const task of tasks) {
    if (task.id === id) return task;
    const child = task.children.find((c) => c.id === id);
    if (child) return child;
  }
  return null;
}

export function applyDone(tasks: TaskItem[], id: string, done: boolean): TaskItem[] {
  let found = false;
  const updated = tasks.map((task) => {
    if (task.id === id) {
      found = true;
      return {
        ...task,
        done,
        completedDay: done ? task.completedDay : null,
        overdueDays: done ? 0 : task.overdueDays,
      };
    }
    if (task.children.length) {
      const children = applyDone(task.children, id, done);
      if (children !== task.children) {
        found = true;
        return { ...task, children };
      }
    }
    return task;
  });
  return found ? openFirst(updated) : tasks;
}

export function applyDeleted(tasks: TaskItem[], ids: ReadonlySet<string>): TaskItem[] {
  if (ids.size === 0) return tasks;
  return tasks
    .filter((task) => !ids.has(task.id))
    .map((task) =>
      task.children.some((c) => ids.has(c.id))
        ? { ...task, children: task.children.filter((c) => !ids.has(c.id)) }
        : task,
    );
}

/**
 * 标题下面的一排胶囊，顺序固定：日期或时间（延期时只写延期）→ 标签 → 链接 → 图片。
 */
export function taskChips(
  task: TaskItem,
  today: string,
  { dayLabel = "today", onDay, hideTag = false }: {
    dayLabel?: DayLabel;
    /** 日历里某一天的清单：那一天的只写时间 */
    onDay?: string;
    hideTag?: boolean;
  } = {},
): TaskChip[] {
  const chips: TaskChip[] = [];
  if (task.overdueDays > 0) {
    chips.push({ kind: "overdue", text: `延期 ${task.overdueDays} 天` });
  } else {
    const text = dayLabel === "completed"
      ? relativeDay(task.completedDay ?? today, today)
      : scheduleText(task.schedule, today, {
        hideDay: onDay ?? (dayLabel === "today" ? today : undefined),
      });
    if (text) chips.push({ kind: "time", text });
  }
  if (task.tag && !hideTag) {
    chips.push({ kind: "tag", text: task.tag.name, color: task.tag.color });
  }
  if (task.linkCount > 0) chips.push({ kind: "meta", text: `链接 ${task.linkCount}` });
  if (task.imageCount > 0) chips.push({ kind: "meta", text: `图片 ${task.imageCount}` });
  return chips;
}

/** 详情弹窗里的时间；没有日期为空字符串。 */
export function whenLabel(task: TaskItem, today: string): string {
  const last = lastDay(task.schedule);
  if (task.overdueDays > 0 && last) return `${formatShortDay(last)} · 延期 ${task.overdueDays} 天`;
  return firstDay(task.schedule) ? scheduleText(task.schedule, today) : "";
}

export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}
