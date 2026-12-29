/**
 * 待办命令的线上类型，字段名与 Rust serde 输出一致（snake_case）。
 * 来源：crates/dashboard-domain/src/todo.rs、crates/dashboard-core/src/todo_view.rs。
 */
export type TodoStatus = "open" | "done";

export interface Todo {
  id: string;
  title: string;
  notes: string;
  /** 自己填的时间；列表显示用 TodoView.effective */
  schedule: Schedule;
  /** 子任务恒为 none。后端总会给，测试可以不写 */
  repeat?: TodoRepeat;
  /** 每几天、周、月、年一次，1–99 */
  repeat_interval?: number;
  /** 1 = 周一 … 7 = 周日，只有 weekly 会有；空的表示跟着开始日期的周几 */
  repeat_weekdays?: number[];
  /** 空字符串 = 没有 */
  location: string;
  /** 提前几分钟提醒，0 = 到点时，null = 不提醒 */
  remind_minutes: number | null;
  tag_id: string | null;
  parent_id: string | null;
  status: TodoStatus;
  completed_at: string | null;
  completed_day: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export type TodoRepeat = "none" | "daily" | "weekly" | "monthly" | "yearly";

export type DayPeriod = "morning" | "afternoon" | "evening";

/**
 * 时间安排（012 ADDED-1）。只填开始 = 到点做，只填结束 = 截止，都填 = 一段时间，都不填 = 没有日期。
 * 日期是本地日期，时间是本地钟面时间 HH:MM。
 */
export interface Schedule {
  start: { day: string | null; time: string | null; period: DayPeriod | null } | null;
  end: { day: string | null; time: string | null } | null;
  all_day: boolean;
}

/** 标签（012 ADDED-6），一条待办至多一个。 */
export interface Tag {
  id: string;
  name: string;
  /** #RRGGBB */
  color: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface Occurrence {
  /** 哪一次，用它第一天的日期表示；子任务与父任务相同 */
  day: string;
  /** current = 现在该做的，只有它会延期；missed = 过去没做、已被后面的一次取代 */
  state: "done" | "current" | "missed" | "upcoming";
}

/** 勾选的返回：操作的是哪一次，和之后该做的是哪天。 */
export interface TodoSetDone extends Todo {
  occurrence_day: string | null;
  next_day: string | null;
}

export interface TodoView extends Todo {
  /** 重复待办的哪一次，不重复为 null；同一编号会有好几次，时间和完成状态都是这一次的 */
  occurrence?: Occurrence | null;
  /** 跟随父任务、借用子任务之后实际生效的时间，列表显示用这个 */
  effective: Schedule;
  effective_from: "self" | "parent" | "children";
  /** 本地日期时间，不带时区 */
  remind_at: string | null;
  is_overdue: boolean;
  overdue_days: number;
  carried_forward: boolean;
  /** 父任务的全部子任务，含以前完成的。下面三项后端总会给，测试可以不写 */
  children?: TodoView[];
  link_count?: number;
  image_count?: number;
}

export interface DayAgenda {
  day: string;
  planned: TodoView[];
  carried: TodoView[];
  completed_earlier: TodoView[];
  /** 父任务还没到日子，但有子任务落在当天。算当天的一件事 */
  child_due: TodoView[];
  done_count: number;
  total_count: number;
}

/** 每天完成的数量，按完成日统计，含子任务；周一起，到今天为止 */
export interface TodoHeatmap {
  from: string;
  to: string;
  days: { day: string; done_count: number }[];
  total_done: number;
  streak_days: number;
}

export interface DayCounts {
  day: string;
  planned_count: number;
  open_count: number;
  done_count: number;
  carried_count: number;
}

export interface TodoAttachment {
  id: string;
  todo_id: string;
  kind: "link" | "image";
  url: string | null;
  title: string | null;
  blob_sha256: string | null;
  mime: string | null;
  size_bytes: number | null;
  width: number | null;
  height: number | null;
  sort_order: number;
  created_at: string;
  deleted_at: string | null;
}

export interface TodoDetail extends TodoView {
  attachments: TodoAttachment[];
}

/** 新建待办的入参：嵌套对象用 camelCase（见 todo_commands.rs 的 CreateParams）。 */
export interface CreateTodoParams {
  title: string;
  notes?: string;
  links?: string[];
  schedule?: Schedule;
  /** 给了就整个替换规则，没给的间隔和周几回到默认 */
  repeat?: TodoRepeat;
  repeatInterval?: number;
  repeatWeekdays?: number[];
  location?: string;
  remindMinutes?: number | null;
  tagId?: string | null;
  parentId?: string;
  children?: { title: string }[];
}

/** 修改待办：缺键 = 不改，null = 清除。 */
export interface TodoPatch {
  title?: string;
  notes?: string;
  sortOrder?: number;
  schedule?: Schedule;
  /** 给了就整个替换规则，没给的间隔和周几回到默认 */
  repeat?: TodoRepeat;
  repeatInterval?: number;
  repeatWeekdays?: number[];
  location?: string;
  remindMinutes?: number | null;
  tagId?: string | null;
}
