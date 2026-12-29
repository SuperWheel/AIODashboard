import type { DayAgenda, Tag, TodoView } from "../api/types";
import { DEFAULT_EVENT_COLOR } from "../days/color";
import { formatShortDay } from "./day";
import { repeatOf, repeatText, taskKey, todoIds, todoRef, withRepeat } from "./repeat";
import {
  hasDay,
  lastDay,
  relativeDay,
  scheduleText,
} from "./schedule";
import type { DayLabel, TaskChip, TaskItem } from "./types";

/** 不用再管的：做完的待办、已结束的日程。 */
export function isOver({ done, event }: Pick<TaskItem, "done" | "event">): boolean {
  return done || event?.state === "ended";
}

/** 不用再管的排到后面，其余保持原来的顺序。 */
export function openFirst<T extends Pick<TaskItem, "done" | "event">>(items: T[]): T[] {
  return [...items].sort((a, b) => Number(isOver(a)) - Number(isOver(b)));
}

const keyOf = (view: TodoView) => taskKey(view.id, view.occurrence);

function mapSingle(view: TodoView, tags: readonly Tag[]): TaskItem {
  const done = view.status === "done";
  // 指向已删除或还没同步到的标签时，按没有标签处理
  const tag = view.tag_id
    ? tags.find((t) => t.id === view.tag_id && t.deleted_at === null)
    : undefined;
  return {
    id: keyOf(view),
    title: view.title,
    notes: view.notes,
    done,
    ...(view.kind === "event" && {
      event: { state: view.event_state ?? "upcoming", color: view.color ?? DEFAULT_EVENT_COLOR },
    }),
    schedule: view.effective,
    repeat: (view.repeat ?? "none") === "none" ? undefined : repeatOf(view),
    completedDay: done ? view.completed_day : null,
    tag: tag ? { id: tag.id, name: tag.name, color: tag.color } : null,
    ...(view.location && { location: view.location }),
    ...(!done && view.is_overdue && { overdue: true }),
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

/** 今天到期的子任务，规则与 todo_view.rs 的 child_due_done 一致。 */
function dueToday(view: TodoView, today: string): string[] {
  return (view.children ?? [])
    .filter((child) => {
      // 看自己填的日期：跟随父任务的子任务没有，不算今天到期
      const own = child.schedule;
      const last = lastDay(own);
      return last !== null
        && (hasDay(own, today)
          || (last < today && (child.completed_day === today || child.is_overdue)));
    })
    .map(keyOf);
}

/** 把几次查询的结果合成卡片：同一张只留第一次出现的，子任务收进父任务。 */
export function buildTasks(views: TodoView[], tags: readonly Tag[] = []): TaskItem[] {
  const byKey = new Map<string, TodoView>();
  for (const view of views) {
    if (view.deleted_at == null && !byKey.has(keyOf(view))) byKey.set(keyOf(view), view);
  }

  // 父卡可能排在子任务之后，且旧接口不一定返回 children。
  const cards: TodoView[] = [];
  const childrenByParent = new Map<string, Map<string, TodoView>>();
  for (const view of byKey.values()) {
    const parent = view.parent_id ? byKey.get(taskKey(view.parent_id, view.occurrence)) : undefined;
    if (!Array.isArray(parent?.children)) {
      cards.push(view);
      continue;
    }
    // 父卡的列表可能不完整，保留日程中单独返回的子任务。
    let children = childrenByParent.get(keyOf(parent));
    if (!children) {
      children = new Map(parent.children.map((child) => [keyOf(child), child]));
      childrenByParent.set(keyOf(parent), children);
    }
    if (!children.has(keyOf(view))) children.set(keyOf(view), view);
  }

  return openFirst(cards.map((card) => {
    const children = childrenByParent.get(keyOf(card));
    return toTaskItem(children ? { ...card, children: [...children.values()] } : card, tags);
  }));
}

/** 今天的卡片。more 是待办页另外查到的条目（接下来、没有日期、最近完成的）。 */
export function buildTodayTasks(
  agenda: DayAgenda,
  tags: readonly Tag[] = [],
  more: TodoView[] = [],
): TaskItem[] {
  const due = new Map(agenda.child_due.map((view) => [keyOf(view), dueToday(view, agenda.day)]));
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
  if (isOver(task) || !task.dueToday?.length) return isOver(task);
  return task.children.every((c) => c.done || !task.dueToday!.includes(c.id));
}

/** 没结束的日程算「还剩」，已结束的算「做完」（023 U3）。 */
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

/** 日程不能打勾，原样返回。 */
export function applyDone(tasks: TaskItem[], id: string, done: boolean): TaskItem[] {
  let found = false;
  const updated = tasks.map((task) => {
    if (task.id === id && !task.event) {
      found = true;
      return {
        ...task,
        done,
        overdue: done ? undefined : task.overdue,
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

/** 删除作用于整条，重复待办的几次一起消失。 */
export function applyDeleted(tasks: TaskItem[], keys: ReadonlySet<string>): TaskItem[] {
  if (keys.size === 0) return tasks;
  const ids = new Set(todoIds(keys));
  const gone = (task: TaskItem) => ids.has(todoRef(task.id).id);
  return tasks
    .filter((task) => !gone(task))
    .map((task) =>
      task.children.some(gone)
        ? { ...task, children: task.children.filter((c) => !gone(c)) }
        : task,
    );
}

/** 「延期 2 天」；今天过了钟点的写「已逾期」。没逾期为空字符串。 */
export function lateText({ overdue, overdueDays }: Pick<TaskItem, "overdue" | "overdueDays">): string {
  if (overdueDays > 0) return `延期 ${overdueDays} 天`;
  return overdue ? "已逾期" : "";
}

/** 「进行中」「已结束」；待办、没开始的日程、当天的全天日程为空字符串。 */
export function eventStateText({ event, schedule }: Pick<TaskItem, "event" | "schedule">): string {
  if (event?.state === "ended") return "已结束";
  return event?.state === "ongoing" && !schedule.all_day ? "进行中" : "";
}

/**
 * 标题下面的一排胶囊，顺序固定：日期或时间（逾期时只写逾期）→ 标签 → 链接 → 图片。
 * 日程在时间后面写状态和重复，标签后面写地点（023 ADDED-17）。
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
  const late = lateText(task);
  if (late) {
    chips.push({ kind: "overdue", text: late });
  } else {
    const when = () => scheduleText(task.schedule, today, {
      hideDay: onDay ?? (dayLabel === "today" ? today : undefined),
    });
    const text = dayLabel === "completed"
      ? relativeDay(task.completedDay ?? today, today)
      : task.event ? when() : withRepeat(when(), task.repeat);
    if (text) chips.push({ kind: "time", text });
  }
  if (task.event) {
    const state = eventStateText(task);
    if (state) chips.push({ kind: task.event.state === "ongoing" ? "ongoing" : "meta", text: state });
    if (task.repeat) chips.push({ kind: "meta", text: repeatText(task.repeat) });
  }
  if (task.tag && !hideTag) {
    chips.push({ kind: "tag", text: task.tag.name, color: task.tag.color });
  }
  if (task.event && task.location) chips.push({ kind: "meta", text: task.location });
  if (task.linkCount > 0) chips.push({ kind: "meta", text: `链接 ${task.linkCount}` });
  if (task.imageCount > 0) chips.push({ kind: "meta", text: `图片 ${task.imageCount}` });
  return chips;
}

/** 详情弹窗里的时间；没有日期为空字符串。 */
export function whenLabel(task: TaskItem, today: string): string {
  const last = lastDay(task.schedule);
  if (task.overdueDays > 0 && last) {
    return withRepeat(`${formatShortDay(last)} · ${lateText(task)}`, task.repeat);
  }
  if (!last) return "";
  const text = [scheduleText(task.schedule, today), lateText(task)].filter(Boolean).join(" · ");
  return withRepeat(text, task.repeat);
}

export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}
