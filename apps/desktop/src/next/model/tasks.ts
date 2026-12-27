import type { DayAgenda, TodoAttachment, TodoView } from "../api/types";
import { addDays, formatShortDay } from "./day";
import type { SubtitlePart, TaskItem } from "./types";

export type AttachmentCounts = { links: number; images: number };

export function countAttachments(attachments: TodoAttachment[]): AttachmentCounts {
  let links = 0;
  let images = 0;
  for (const attachment of attachments) {
    if (attachment.deleted_at != null) continue;
    if (attachment.kind === "link") links++;
    else if (attachment.kind === "image") images++;
  }
  return { links, images };
}

export function openFirst<T extends { done: boolean }>(items: T[]): T[] {
  return [...items].sort((a, b) => Number(a.done) - Number(b.done));
}

const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
const periods = { morning: "上午", afternoon: "下午", evening: "晚上" };

function taskTime(view: TodoView): string | null {
  const { time } = view;
  if (time?.kind === "period") return periods[time.value] ?? null;
  if (!time || !clockTime.test(time.value)) return null;
  const clock = time.value.slice(0, 5);
  return time.kind === "before" ? `${clock} 前` : clock;
}

function mapSingle(view: TodoView, counts?: AttachmentCounts): TaskItem {
  const done = view.status === "done";
  return {
    id: view.id,
    title: view.title,
    notes: view.notes,
    done,
    day: view.planned_day,
    time: taskTime(view),
    overdueDays: !done && view.is_overdue ? view.overdue_days : 0,
    linkCount: counts?.links ?? view.link_count ?? 0,
    imageCount: counts?.images ?? view.image_count ?? 0,
    createdAt: view.created_at,
    children: [],
  };
}

function mapCard(
  view: TodoView,
  counts?: AttachmentCounts,
  byId?: ReadonlyMap<string, AttachmentCounts>,
): TaskItem {
  const task = mapSingle(view, counts);
  if (view.children) {
    task.children = openFirst(view.children
      .filter((child) => child.deleted_at == null)
      .map((child) => mapSingle(child, byId?.get(child.id))));
  }
  return task;
}

export function toTaskItem(view: TodoView, counts?: AttachmentCounts): TaskItem {
  return mapCard(view, counts);
}

/** 今天到期的子任务，规则与 todo_view.rs 的 child_due_done 一致。 */
function dueToday(view: TodoView, today: string): string[] {
  return (view.children ?? [])
    .filter((c) => !c.day_inherited
      && (c.planned_day === today
        || (c.planned_day < today && (c.completed_day === today || c.is_overdue))))
    .map((c) => c.id);
}

export function buildTodayTasks(
  agenda: DayAgenda,
  counts?: ReadonlyMap<string, AttachmentCounts>,
): TaskItem[] {
  const byId = new Map<string, TodoView>();
  const due = new Set(agenda.child_due.map((view) => view.id));
  for (const view of [
    ...agenda.carried, ...agenda.planned, ...agenda.child_due, ...agenda.completed_earlier,
  ]) {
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
    const view = children ? { ...card, children: [...children.values()] } : card;
    const task = mapCard(view, counts?.get(card.id), counts);
    if (due.has(card.id)) task.dueToday = dueToday(card, agenda.day);
    return task;
  }));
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

export function applyDone(tasks: TaskItem[], id: string, done: boolean): TaskItem[] {
  let found = false;
  const updated = tasks.map((task) => {
    if (task.id === id) {
      found = true;
      return { ...task, done, overdueDays: done ? 0 : task.overdueDays };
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

export function subtitleParts(task: TaskItem): SubtitlePart[] {
  const parts: SubtitlePart[] = [];
  if (task.time && !task.overdueDays) {
    // 父任务不在今天，只写时刻会被看成今天
    const text = task.dueToday ? `${formatShortDay(task.day)} ${task.time}` : task.time;
    parts.push({ kind: "time", text });
  }
  if (task.linkCount > 0) parts.push({ kind: "meta", text: `链接 ${task.linkCount}` });
  if (task.imageCount > 0) parts.push({ kind: "meta", text: `图片 ${task.imageCount}` });
  if (task.overdueDays > 0) parts.push({ kind: "overdue", text: `延期 ${task.overdueDays} 天` });
  return parts;
}

export function whenLabel(task: TaskItem, today: string): string {
  if (task.overdueDays > 0) return `${formatShortDay(task.day)} · 延期 ${task.overdueDays} 天`;
  let date = formatShortDay(task.day);
  if (task.day === today) date = "今天";
  else if (task.day === addDays(today, 1)) date = "明天";
  else if (task.day === addDays(today, -1)) date = "昨天";
  return task.time ? `${date} ${task.time}` : date;
}

export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}
