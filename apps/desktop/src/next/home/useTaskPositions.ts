import { useLayoutEffect, useReducer, useRef } from "react";
import type { TaskItem } from "../model/types";
import { DURATION, useReducedMotion } from "../motion";

/** 跨清单时 FlipList 只看到删除和新增。先在原位画勾，筛选、增删或同组排序直接交给它。 */
export function beforeRegroup<T extends Pick<TaskItem, "id" | "done">>(before: T[][], next: T[][]) {
  if (before === next || before.length !== next.length) return next;
  const current = new Map<string, { task: T; group: number }>();
  next.forEach((tasks, group) => tasks.forEach(task => current.set(task.id, { task, group })));
  let crossing = false;
  let count = 0;
  for (const [group, tasks] of before.entries()) {
    for (const task of tasks) {
      const entry = current.get(task.id);
      if (!entry) return next;
      if (entry.group !== group && entry.task.done !== task.done) crossing = true;
      count++;
    }
  }
  if (!crossing || count !== current.size) return next;
  return before.map(tasks => tasks.map(task => current.get(task.id)!.task));
}

export function useTaskPositions(groups: TaskItem[][]) {
  const reduced = useReducedMotion();
  const previous = useRef(groups);
  const [, redraw] = useReducer(n => n + 1, 0);
  const rows = reduced ? groups : beforeRegroup(previous.current, groups);
  const holding = rows !== groups;
  useLayoutEffect(() => {
    if (!holding) {
      previous.current = groups;
      return;
    }
    const timer = window.setTimeout(() => {
      previous.current = groups;
      redraw();
    }, DURATION.base);
    return () => window.clearTimeout(timer);
  }, [holding, groups]);
  return rows;
}
