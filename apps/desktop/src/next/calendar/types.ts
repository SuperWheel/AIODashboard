import type { HeatLevel, TaskItem } from "../model/types";

/** 卡片的三个停靠高度：0 单周、1 整月、2 整月展开 */
export type Detent = 0 | 1 | 2;

export type SpecialKind = "birthday" | "anniversary" | "countdown";

/** 特殊日在日历里的样子。已经换算成「这一次落在哪天」，日历不自己推算周年。 */
export interface CalendarSpecial {
  id: string;
  kind: SpecialKind;
  /** 这一次落在哪天，YYYY-MM-DD */
  day: string;
  /** 清单里的名称：「在一起 3 周年」 */
  title: string;
  /** 整月展开的格子里用的短名：「在一起」 */
  short: string;
  /** 清单里类型后面的补充：「2023 年 12 月 27 日起」；没有为 null */
  detail: string | null;
  /** #RRGGBB */
  color: string;
}

/** open 没做完，timed 有起止时间且没做完，late 延期，done 做完了 */
export type EntryKind = "open" | "timed" | "late" | "done";

export interface CalendarEntry {
  id: string;
  label: string;
  kind: EntryKind;
}

/** 月汇总里的一天。没有任何安排的日子可以不返回。 */
export interface CalendarDay {
  day: string;
  /** 工作量档位，见 layout.ts 的 workLevel */
  level: HeatLevel;
  /** 当天待办总数，不含特殊日 */
  total: number;
  open: number;
  /** 按显示顺序，不含特殊日 */
  entries: CalendarEntry[];
  specials: CalendarSpecial[];
}

/** 某一天的清单。完成数由 tasks 算出，特殊日不计入。 */
export interface DayPlan {
  day: string;
  specials: CalendarSpecial[];
  tasks: TaskItem[];
}

export type UpcomingItem =
  | { kind: "task"; task: TaskItem }
  | { kind: "special"; special: CalendarSpecial };

/** 日历页的数据来源。示例实现见 demo.ts，合并时换成 Tauri 命令。 */
export interface CalendarSource {
  /** 首尾都含 */
  days(from: string, to: string): Promise<CalendarDay[]>;
  plan(day: string): Promise<DayPlan>;
  /** 首尾都含；只要没做完的待办和特殊日，按日期排好 */
  upcoming(from: string, to: string): Promise<UpcomingItem[]>;
  setDone(id: string, done: boolean): Promise<void>;
}
