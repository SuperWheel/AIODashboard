import type { Tag } from "../api/types";
import { firstDay, hasDay, lastDay, sortKey } from "./schedule";
import { isOver, openFirst } from "./tasks";
import type { TaskItem } from "./types";

/** 总览的「今天」默认放几条。 */
export const HOME_LIMIT = 5;

/** 超过上限时：前几条照常显示，下一条露半截，hidden 是还藏着几条（含露半截的那条）。 */
export function foldTasks(
  tasks: TaskItem[],
  limit = HOME_LIMIT,
): { shown: TaskItem[]; peek: TaskItem | null; hidden: number } {
  const hidden = Math.max(0, tasks.length - limit);
  return { shown: tasks.slice(0, limit), peek: tasks[limit] ?? null, hidden };
}

/**
 * 同一天里日程在前、待办在后，各按时间先后；做完的待办排在最后、保持原来的顺序。
 * 已结束的日程留在原位，要沉到后面的再过一遍 openFirst。day 是某一天的清单时给出那一天。
 */
export function byTime(tasks: TaskItem[], day?: string): TaskItem[] {
  const open = tasks
    .filter((t) => !t.done)
    .map((task) => ({ task, key: sortKey(task.schedule, day) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ task }) => task);
  return [...open, ...tasks.filter((t) => t.done)];
}

export interface TodoGroups {
  late: TaskItem[];
  today: TaskItem[];
  next: TaskItem[];
  undated: TaskItem[];
}

export function groupTodos(tasks: TaskItem[], today: string): TodoGroups {
  const groups: TodoGroups = { late: [], today: [], next: [], undated: [] };
  for (const task of byTime(tasks, today)) {
    const first = firstDay(task.schedule);
    if (task.dueToday || hasDay(task.schedule, today)) groups.today.push(task);
    else if (first !== null && first > today) groups.next.push(task);
    // 以前就结束了的日程不用再列
    else if (task.event) continue;
    else if (task.done) {
      // 刚勾选、还没重新读取的没有完成日，就是今天做完的；以前完成的不在这一页列
      if ((task.completedDay ?? today) === today) groups.today.push(task);
    } else if (first === null) groups.undated.push(task);
    else groups.late.push(task);
  }
  groups.today = openFirst(groups.today);
  return groups;
}

/** 一个标签下的全部条目：没完成的按时间，完成的按完成日从近到远。已结束的日程算完成，按结束那天排。 */
export function tagGroups(
  tasks: TaskItem[],
  tagId: string,
  today: string,
): { open: TaskItem[]; done: TaskItem[] } {
  return split(tasks.filter((t) => t.tag?.id === tagId), today);
}

/** 标题或子任务标题里有这几个字的，不分大小写。 */
export function searchTasks(tasks: TaskItem[], query: string, today: string) {
  const wanted = query.toLowerCase();
  const has = (t: TaskItem): boolean => t.title.toLowerCase().includes(wanted) || t.children.some(has);
  return split(tasks.filter(has), today);
}

function split(tasks: TaskItem[], today: string) {
  const mine = byTime(tasks);
  const doneDay = (t: TaskItem) => (t.event ? lastDay(t.schedule) : t.completedDay) ?? today;
  return {
    open: mine.filter((t) => !isOver(t)),
    done: mine.filter(isOver).sort((a, b) => doneDay(b).localeCompare(doneDay(a))),
  };
}

export interface TagFilter {
  tag: Tag;
  open: number;
}

/** 筛选胶囊上的未完成件数。 */
export function tagFilters(
  tasks: TaskItem[],
  tags: readonly Tag[],
): { all: number; tags: TagFilter[] } {
  const open = tasks.filter((t) => !isOver(t));
  return {
    all: open.length,
    tags: tags
      .filter((tag) => tag.deleted_at === null)
      .map((tag) => ({ tag, open: open.filter((t) => t.tag?.id === tag.id).length })),
  };
}
