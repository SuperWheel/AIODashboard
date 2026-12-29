import type { TaskItem } from "../model/types";

/** 点一下日程行要做的事。待办行点了没有反应，页面没给入口时日程也没有。 */
export function openOnTap(
  { id, event }: Pick<TaskItem, "id" | "event">,
  onOpenEvent?: (id: string) => void,
): (() => void) | undefined {
  return event && onOpenEvent && (() => onOpenEvent(id));
}
