import { todoRef } from "./repeat";
import type { TaskItem } from "./types";

/** 删除前的那句话。带子任务的写明一起删几个，重复的写明历史也会删。同一条的几次只算一条。 */
export function deleteQuestion(tasks: TaskItem[]): string {
  const todos = [...new Map(tasks.map((task) => [todoRef(task.id).id, task])).values()];
  const children = todos.reduce((sum, task) => sum + task.children.length, 0);
  const what = todos.length === 1 ? "这条待办" : ` ${todos.length} 条待办`;
  return `删除${what}${children > 0 ? `和 ${children} 个子任务` : ""}？${
    todos.some((task) => task.repeat) ? "以前完成的记录也会一起删除" : ""
  }`;
}
