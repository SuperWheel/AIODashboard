import type { TodoSource } from "../api/source";
import { loadTags, useTaskList, type TaskList, type TaskPage } from "../home/useTaskList";
import { addDays } from "../model/day";
import { buildTodayTasks } from "../model/tasks";

/** 标签视图的「已完成」往前看几天 */
export const DONE_DAYS = 7;

/** 这一页的分组都是待办的概念，不列日程（023 U30）。每 4 秒重读一次，到点的逾期跟着变。 */
export async function loadTodos(source: TodoSource, today: string): Promise<TaskPage> {
  const [agenda, range, undated, tags] = await Promise.all([
    source.dayAgenda(today),
    source.range(addDays(today, -DONE_DAYS)),
    source.undated(),
    loadTags(source),
  ]);
  const tasks = buildTodayTasks(agenda, tags, [...range, ...undated]).filter((task) => !task.event);
  return { tasks, tags };
}

export function useTodoData(
  source: TodoSource,
  today: string,
  active: boolean,
  refreshKey: number,
): TaskList {
  return useTaskList(loadTodos, source, today, active, refreshKey);
}
