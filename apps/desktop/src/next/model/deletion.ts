import type { TaskItem } from "./types";

/** 删除前的那句话。带子任务的写明一起删几个。 */
export function deleteQuestion(tasks: TaskItem[]): string {
  const children = tasks.reduce((sum, task) => sum + task.children.length, 0);
  const what = tasks.length === 1 ? "这条待办" : ` ${tasks.length} 条待办`;
  return `删除${what}${children > 0 ? `和 ${children} 个子任务` : ""}？`;
}
