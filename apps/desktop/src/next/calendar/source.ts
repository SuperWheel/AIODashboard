import { loadTags } from "../home/useTaskList";
import type { TodoSource } from "../api/source";
import type { DayAgenda } from "../api/types";
import { addDays } from "../model/day";
import { byTime } from "../model/groups";
import { todoRef } from "../model/repeat";
import { sortKey } from "../model/schedule";
import { buildTasks, buildTodayTasks, isOver, lateText } from "../model/tasks";
import type { TaskItem } from "../model/types";
import type { CalendarDay, CalendarEntry, CalendarSource } from "./types";

/** 后端一次最多给 124 天（012 ADDED-3） */
const MAX_DAYS = 124;

function toEntry(task: TaskItem, day: string): CalendarEntry {
  // sortKey 是「日期 类别 钟点」，全天的没有钟点；勾掉的待办都在最后
  const at = task.done ? "~" : sortKey(task.schedule, day).split(" ")[2] ?? "";
  const entry = { id: task.id, label: task.title, at };
  if (isOver(task)) return { ...entry, kind: "done" };
  if (task.event) return { ...entry, kind: "event", color: task.event.color };
  return { ...entry, kind: lateText(task) ? "late" : "open" };
}

function toCalendarDay(agenda: DayAgenda): CalendarDay {
  const { day, total_count: total, done_count, planned } = agenda;
  // 两个合计都含日程，日程只会出现在 planned 里
  const events = planned.filter((view) => view.kind === "event");
  const done = done_count - events.filter((view) => view.event_state === "ended").length;
  return {
    day, total, done,
    events: events.length,
    open: total - events.length - done,
    entries: byTime(buildTodayTasks(agenda), day).map((task) => toEntry(task, day)),
  };
}

/** 日历要的三种查询都由待办来源换算，换后端时不用另写一份。 */
export function createCalendarSource(todo: TodoSource): CalendarSource {
  return {
    async days(from, to) {
      const parts: Promise<DayAgenda[]>[] = [];
      for (let start = from; start <= to; start = addDays(start, MAX_DAYS)) {
        const end = addDays(start, MAX_DAYS - 1);
        parts.push(todo.calendar(start, end < to ? end : to));
      }
      return (await Promise.all(parts)).flat().map(toCalendarDay);
    },
    async plan(day) {
      const [agenda, tags] = await Promise.all([todo.dayAgenda(day), loadTags(todo)]);
      return { day, tasks: byTime(buildTodayTasks(agenda, tags), day) };
    },
    async upcoming(from, to) {
      const [views, tags] = await Promise.all([todo.range(from, to), loadTags(todo)]);
      return byTime(buildTasks(views, tags)).filter((task) => !isOver(task));
    },
    async setDone(key, done) {
      const { id, occurrence } = todoRef(key);
      await todo.setDone(id, done, occurrence);
    },
    remove: async (key) => void (await todo.setDeleted(todoRef(key).id, true)),
  };
}
