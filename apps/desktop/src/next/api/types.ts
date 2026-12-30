/**
 * 待办命令的线上类型，字段名与 Rust serde 输出一致（snake_case）。
 * 来源：crates/dashboard-domain/src/todo.rs、crates/dashboard-core/src/todo_view.rs。
 */
export type TodoStatus = "open" | "done";

/** 待办要人勾完成；日程到点自己开始、自己结束（023） */
export type TodoKind = "todo" | "event";

/** 日程此刻的状态。只由后端算，界面不自己比钟点 */
export type EventState = "upcoming" | "ongoing" | "ended";

export interface Todo {
  id: string;
  kind: TodoKind;
  title: string;
  notes: string;
  /** 自己填的时间；列表显示用 TodoView.effective */
  schedule: Schedule;
  /** 子任务恒为 none。后端总会给，测试可以不写 */
  repeat?: TodoRepeat;
  /** 每几天、周、月、年一次，1–99 */
  repeat_interval?: number;
  /** 1 = 周一 … 7 = 周日，只有 weekly 会有；空的表示跟着第一次那天的周几 */
  repeat_weekdays?: number[];
  /** 空字符串 = 没有 */
  location: string;
  /** 日程 #RRGGBB，待办恒为 null */
  color: string | null;
  /** 提前的分钟数，0 = 准时；升序、不重复、最多 5 个，空的 = 不提醒 */
  reminders: number[];
  /** 闹钟提醒：最靠近到期或开始的那个按闹钟方式提醒。后端总会给，测试可以不写 */
  remind_alarm?: boolean;
  tag_id: string | null;
  parent_id: string | null;
  /** 日程恒为 open，看 TodoView.event_state */
  status: TodoStatus;
  completed_at: string | null;
  completed_day: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export type TodoRepeat = "none" | "daily" | "weekly" | "monthly" | "yearly";

/**
 * 时间安排（023 ADDED-2、ADDED-5）。待办的 start 恒为 null，end 是到期时间，都为 null = 没有到期时间；
 * 日程两头都有。日期是本地日期，时间是本地钟面时间 HH:MM。
 */
export interface Schedule {
  start: { day: string | null; time: string | null } | null;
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
  /** 跟随父任务之后实际生效的时间，列表显示用这个 */
  effective: Schedule;
  effective_from: "self" | "parent";
  /** 待办为 null */
  event_state: EventState | null;
  /** 和 reminders 一一对应的本地日期时间，如 2026-12-28T14:45；不会提醒时为空 */
  remind_times: string[];
  /** 日程恒为 false */
  is_overdue: boolean;
  /** 今天过了到期钟点：is_overdue 为 true，这里是 0 */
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

export interface DayDone {
  day: string;
  /** 已含 event_count */
  done_count: number;
  /** 这一天结束的日程 */
  event_count: number;
}

/** 每天完成的数量，按完成日统计，含子任务和已结束的日程；周一起，到今天为止 */
export interface TodoHeatmap {
  from: string;
  to: string;
  days: DayDone[];
  total_done: number;
  /** 连续完成的天数，只看待办 */
  streak_days: number;
}

export interface DayCounts {
  day: string;
  planned_count: number;
  /** 这一项和 carried_count 只看待办，其余两项含日程 */
  open_count: number;
  done_count: number;
  carried_count: number;
  /** 这一天的日程 */
  event_count: number;
  /** 其中已结束的 */
  ended_event_count: number;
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
  /** 不给时按时间推断：开始和结束都有日期、没有子任务的是日程 */
  kind?: TodoKind;
  /** 只有日程能给 */
  color?: string;
  notes?: string;
  links?: string[];
  schedule?: Schedule;
  /** 给了就整个替换规则，没给的间隔和周几回到默认 */
  repeat?: TodoRepeat;
  repeatInterval?: number;
  repeatWeekdays?: number[];
  location?: string;
  /** 不给或空的 = 不提醒；没给但开了闹钟、又有日期的，按「准时」 */
  reminders?: number[];
  /** 默认 false，没有提醒时也是 false */
  remindAlarm?: boolean;
  tagId?: string | null;
  parentId?: string;
  children?: { title: string }[];
}

/** 修改待办：缺键 = 不改，null = 清除。 */
export interface TodoPatch {
  title?: string;
  /** 和现在不同就是换类型；同时没给 schedule 时后端自动换算时间 */
  kind?: TodoKind;
  /** 只有日程能给 */
  color?: string;
  notes?: string;
  sortOrder?: number;
  schedule?: Schedule;
  /** 给了就整个替换规则，没给的间隔和周几回到默认 */
  repeat?: TodoRepeat;
  repeatInterval?: number;
  repeatWeekdays?: number[];
  location?: string;
  reminders?: number[];
  remindAlarm?: boolean;
  tagId?: string | null;
}
