import { loadTags } from "../home/useTaskList";
import type { TodoSource } from "../api/source";
import type { DayAgenda } from "../api/types";
import { addDays } from "../model/day";
import { byTime } from "../model/groups";
import { todoRef } from "../model/repeat";
import { buildTasks, buildTodayTasks } from "../model/tasks";
import type { TaskItem } from "../model/types";
import type { CalendarDay, CalendarSource, EntryKind } from "./types";

/** 后端一次最多给 124 天（012 ADDED-3） */
const MAX_DAYS = 124;

function entryKind(task: TaskItem): EntryKind {
  if (task.done) return "done";
  if (task.overdueDays > 0) return "late";
  return task.schedule.start?.time && task.schedule.end?.time ? "timed" : "open";
}

function toCalendarDay(agenda: DayAgenda): CalendarDay {
  const tasks = byTime(buildTodayTasks(agenda), agenda.day);
  return {
    day: agenda.day,
    total: agenda.total_count,
    open: agenda.total_count - agenda.done_count,
    entries: tasks.map((task) => ({ id: task.id, label: task.title, kind: entryKind(task) })),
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
      return byTime(buildTasks(views, tags)).filter((task) => !task.done);
    },
    async setDone(key, done) {
      const { id, occurrence } = todoRef(key);
      await todo.setDone(id, done, occurrence);
    },
    remove: async (key) => void (await todo.setDeleted(todoRef(key).id, true)),
  };
}
