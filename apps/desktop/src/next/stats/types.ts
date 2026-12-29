import type { TodoKind } from "../api/types";

/**
 * 统计页的数据接口。字段用 snake_case，和 Rust serde 的输出习惯一致；
 * 「按时」「活跃」「连续」「时段」这些口径由后端决定，前端只负责画。
 */
export type StatsScope = "week" | "month" | "year";

/** 一段统计时间，from 和 to 都是逻辑日 YYYY-MM-DD，两端都含；to 可以晚于今天。 */
export interface StatsPeriod {
  key: string;
  label: string;
  scope: StatsScope;
  from: string;
  to: string;
}

/** 早上（9 点前）、上午（9–12 点）、下午（12–18 点）、晚上（18 点后），名称与后端一致。 */
export type DayBand = "early" | "morning" | "afternoon" | "evening";

export interface DayStat {
  day: string;
  /** 按时 + 顺延 + event_count */
  done_count: number;
  on_time_count: number;
  late_count: number;
  /** 这一天结束的日程，不算按时也不算顺延 */
  event_count: number;
}

export interface MonthStat {
  /** YYYY-MM */
  month: string;
  done_count: number;
  on_time_count: number;
  late_count: number;
  event_count: number;
  /** 百分数，只看待办；没做完过待办时为 null */
  on_time_rate: number | null;
}

export interface DoneItem {
  id: string;
  /** 示例数据不给，按待办算 */
  kind?: TodoKind;
  title: string;
  /** 日程是结束那天 */
  completed_day: string;
  /** 本地时间 HH:MM；全天的日程为空字符串 */
  completed_time: string;
}

export interface BandStat {
  day: string;
  band: DayBand;
  items: DoneItem[];
}

export interface TagStat {
  /** 标签编号，同名的标签靠它区分；示例数据不给 */
  id?: string | null;
  /** 没有标签的待办归在 null 这一项 */
  tag: string | null;
  /** 标签自己的颜色；不给就按名称取预设色 */
  color?: string;
  done_count: number;
  /** 最近完成的几件，小窗里只显示前两件 */
  recent: DoneItem[];
}

export interface PendingItem {
  id: string;
  title: string;
  /** 顺延了几天，0 表示没有顺延 */
  late_days: number;
  /** 没有日期时为 null */
  day: string | null;
  /** 本地时间 HH:MM，没写时间时为 null */
  time: string | null;
}

export interface WordStat {
  text: string;
  count: number;
}

export interface StatsReport {
  /** 按时 + 顺延 + event_count */
  done_count: number;
  on_time_count: number;
  late_count: number;
  /** 已结束的日程 */
  event_count: number;
  /** 百分数，只看待办；没做完过待办时为 null */
  on_time_rate: number | null;
  /** 这段时间里计划了、到现在还没完成的件数 */
  open_count: number;
  active_days: number;
  current_streak: number;
  longest_streak: number;
  /** 从 from 到 min(to, 今天)，每天一项，按日期升序，没有完成的日子也要给 0 */
  days: DayStat[];
  /** 只有年：从 from 所在月到 min(to, 今天) 所在月 */
  months: MonthStat[];
  /** 只有周：有完成的格子才给 */
  bands: BandStat[];
  /** 只有月和年 */
  words: WordStat[];
  tags: TagStat[];
  /** 只有周：顺延的排在前面 */
  pending: PendingItem[];
}

export interface StatsSource {
  /** 示例数据为 true，页面顶部会写明 */
  readonly sample?: boolean;
  /** 不给就用本机今天；示例数据固定在画板那一天 */
  readonly today?: string;
  report(period: StatsPeriod): Promise<StatsReport>;
  /** 某一天完成的条目，热力图小窗用 */
  dayItems(day: string): Promise<DoneItem[]>;
}
