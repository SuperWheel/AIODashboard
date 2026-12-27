import type { TaskItem } from "../model/types";

/** 卡片的三个停靠高度：0 单周、1 整月、2 整月展开 */
export type Detent = 0 | 1 | 2;

/** open 没做完，timed 有起止时间且没做完，late 延期，done 做完了 */
export type EntryKind = "open" | "timed" | "late" | "done";

export interface CalendarEntry {
  id: string;
  label: string;
  kind: EntryKind;
}

/** 月汇总里的一天。没有任何安排的日子可以不返回。特殊日不在这里，由页面另外合进来。 */
export interface CalendarDay {
  day: string;
  /** 当天待办总数，做完没做完都算。格子底色按它分档 */
  total: number;
  open: number;
  /** 按显示顺序 */
  entries: CalendarEntry[];
}

/** 某一天的清单。完成数由 tasks 算出。 */
export interface DayPlan {
  day: string;
  tasks: TaskItem[];
}

/** 日历页的待办来源，实现见 source.ts。 */
export interface CalendarSource {
  /** 首尾都含 */
  days(from: string, to: string): Promise<CalendarDay[]>;
  plan(day: string): Promise<DayPlan>;
  /** 首尾都含；只要没做完的，按日期排好 */
  upcoming(from: string, to: string): Promise<TaskItem[]>;
  setDone(id: string, done: boolean): Promise<void>;
  remove(id: string): Promise<void>;
}
