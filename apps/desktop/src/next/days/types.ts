/** 特殊日：生日、纪念日、倒数日的统称。字段名与后端 serde 对齐（snake_case）。 */
export type DayKind = "birthday" | "anniversary" | "countdown";

export interface DayReminder {
  /** 0 = 当天 */
  days_before: number;
  /** HH:MM */
  time: string;
}

export interface SpecialDay {
  id: string;
  kind: DayKind;
  name: string;
  /** YYYY-MM-DD。生日是出生那天，纪念日是开始那天，倒数日是目标那天 */
  date: string;
  repeat: "yearly" | "none";
  /** #RRGGBB，六个预设或自定义 */
  color: string;
  note: string | null;
  reminders: DayReminder[];
  /** system：从系统日历读入的 */
  source: "aiolist" | "system";
  /** 来自只读的日历：名称、日期、重复改不了 */
  source_readonly: boolean;
}

export interface DaysSnapshot {
  days: SpecialDay[];
  /** 用户拖动排出的顺序；空数组 = 没排过，按离今天的远近排 */
  order: string[];
  /** 用户手动选的首页卡片，按显示顺序；null = 没选过，取排序后的前 3 张 */
  home_picks: string[] | null;
}

/** 面板里能填的内容 */
export type DayInput = Omit<SpecialDay, "id" | "source" | "source_readonly">;

/** 真实实现见 ./source，示例见 ./demo/source。 */
export interface DaysSource {
  list(): Promise<DaysSnapshot>;
  setOrder(ids: string[]): Promise<void>;
  setHomePicks(ids: string[] | null): Promise<void>;
  remove(ids: string[]): Promise<void>;
  create(input: DayInput): Promise<void>;
  /** 缺键 = 不改；类型建好后不能改 */
  edit(id: string, patch: Partial<DayInput>): Promise<void>;
}

/** 一个特殊日在某一次到来时的样子，由 schedule.ts 算出，组件只读它。 */
export interface DayView {
  day: SpecialDay;
  /** 这一次是哪天，YYYY-MM-DD */
  on: string;
  today: string;
  /** 距今天的天数，负数 = 已经过了 */
  daysLeft: number;
  phase: "upcoming" | "today" | "past";
  /** 这一次是几岁 / 第几周年；倒数日为 null */
  years: number | null;
}
