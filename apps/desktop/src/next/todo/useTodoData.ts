import type { TodoSource } from "../api/source";
import { loadTags, useTaskList, type TaskList, type TaskPage } from "../home/useTaskList";
import { addDays } from "../model/day";
import { buildTodayTasks } from "../model/tasks";

/** 标签视图的「已完成」往前看几天 */
export const DONE_DAYS = 7;

async function loadTodos(source: TodoSource, today: string): Promise<TaskPage> {
  const [agenda, range, undated, tags] = await Promise.all([
    source.dayAgenda(today),
    source.range(addDays(today, -DONE_DAYS)),
    source.undated(),
    loadTags(source),
  ]);
  return { tasks: buildTodayTasks(agenda, tags, [...range, ...undated]), tags };
}

export function useTodoData(
  source: TodoSource,
  today: string,
  active: boolean,
  refreshKey: number,
): TaskList {
  return useTaskList(loadTodos, source, today, active, refreshKey);
}
