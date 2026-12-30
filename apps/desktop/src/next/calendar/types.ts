import type { TaskItem } from "../model/types";

/** open 没做完，event 没结束的日程，late 逾期（含今天过了钟点的），done 做完的待办和已结束的日程 */
export type EntryKind = "open" | "event" | "late" | "done";

export interface CalendarEntry {
  id: string;
  label: string;
  kind: EntryKind;
  /** 只有 event 有：日程自己的颜色 */
  color?: string;
  /** 这一天里排在哪：全天的为空，之后按钟点，没有钟点的和做完的在最后。没给按空算 */
  at?: string;
}

/** 格子里的一条系统日程。内容没变时要沿用同一个数组，格子才不会重画，见 systemLines */
export interface SystemLine {
  key: string;
  label: string;
  color: string;
  at: string;
  ended: boolean;
}

/** 月汇总里的一天。没有任何安排的日子可以不返回。特殊日不在这里，由页面另外合进来。 */
export interface CalendarDay {
  day: string;
  /** 待办和日程合计，做完没做完都算。格子底色按它分档 */
  total: number;
  /** 没做完、做完的待办，不含日程 */
  open: number;
  done: number;
  /** 日程，结束没结束都算 */
  events: number;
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
  /** 首尾都含；只要没做完、没结束的，按日期排好 */
  upcoming(from: string, to: string): Promise<TaskItem[]>;
  /** 这两个收的是 TaskItem.id */
  setDone(key: string, done: boolean): Promise<void>;
  remove(key: string): Promise<void>;
}
