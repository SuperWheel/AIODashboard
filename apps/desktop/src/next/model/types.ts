/** 总览页的视图模型：组件只认这里的类型，不直接碰线上类型。 */
export interface TaskItem {
  id: string;
  title: string;
  notes: string;
  done: boolean;
  /** 逻辑日 YYYY-MM-DD */
  day: string;
  /** 已经拼好的文字：「20:00」「15:00 前」「上午」；没有时间为 null */
  time: string | null;
  /** 0 = 没延期 */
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

/** 卡片副文字的一段。time 与 overdue 有各自的颜色和字重。 */
export interface SubtitlePart {
  kind: "time" | "meta" | "overdue";
  text: string;
}

export type HeatLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatCell {
  day: string;
  count: number;
  level: HeatLevel;
  isToday: boolean;
  /** 今天之后的格子留空 */
  isFuture: boolean;
}

export interface HeatmapModel {
  /** 按列（周一到周日）展开，长度 = weeks × 7 */
  cells: HeatCell[];
  total: number;
  streak: number;
}
