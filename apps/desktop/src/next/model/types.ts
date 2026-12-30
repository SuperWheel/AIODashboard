import type { EventState, Schedule } from "../api/types";
import type { RepeatRule } from "./repeat";

export interface TaskTag {
  id: string;
  name: string;
  color: string;
}

/** 日程才有的部分。 */
export interface TaskEvent {
  state: EventState;
  /** #RRGGBB */
  color: string;
}

/** 总览、待办页的视图模型：组件只认这里的类型，不直接碰线上类型。 */
export interface TaskItem {
  /** 见 repeat.ts 的 taskKey：重复待办的每一次各不相同 */
  id: string;
  title: string;
  notes: string;
  /** 打了勾的待办。日程不能打勾，恒为 false；要连已结束的日程一起算，用 tasks.ts 的 isOver */
  done: boolean;
  /** 有它就是日程，没有就是待办 */
  event?: TaskEvent;
  /** 实际生效的时间安排；start 与 end 都为 null = 没有日期 */
  schedule: Schedule;
  /** 不重复时没有 */
  repeat?: RepeatRule;
  /** 完成那天的逻辑日；没完成，或刚勾选还没重新读取时为 null */
  completedDay: string | null;
  tag: TaskTag | null;
  /** 没填就没有 */
  location?: string;
  /** 过了到期时间还没做完；今天过了钟点的 overdueDays 是 0 */
  overdue?: boolean;
  /** 隔天的才算延期，0 = 没延期 */
  overdueDays: number;
  linkCount: number;
  imageCount: number;
  /** RFC3339 */
  createdAt: string;
  /** 父任务还没到日子、因子任务今天到期才出现时给出：今天到期的子任务 */
  dueToday?: string[];
  /** 一级子任务，未完成在前、已完成在后；没有子任务为空数组 */
  children: TaskItem[];
}

/**
 * 胶囊里的日期怎么写：
 * today = 在「今天」的卡片里，今天的只写时间；full = 总是写日期；completed = 写完成那天。
 */
export type DayLabel = "today" | "full" | "completed";

/** 卡片标题下面的一枚胶囊。 */
export type TaskChip =
  | { kind: "overdue" | "time" | "ongoing" | "meta"; text: string }
  | { kind: "tag"; text: string; color: string };

export type HeatLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatCell {
  day: string;
  count: number;
  level: HeatLevel;
  isToday: boolean;
  /** 今天之后的格子照样画，用淡灰底、不描边 */
  isFuture: boolean;
}

export interface HeatmapModel {
  /** 按列（每周第一天起）展开，长度 = weeks × 7 */
  cells: HeatCell[];
  total: number;
  streak: number;
}
