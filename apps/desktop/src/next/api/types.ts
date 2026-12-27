/**
 * 待办命令的线上类型，字段名与 Rust serde 输出一致（snake_case）。
 * 来源：crates/dashboard-domain/src/todo.rs、crates/dashboard-core/src/todo_view.rs。
 */
export type TodoStatus = "open" | "done";

export interface Todo {
  id: string;
  title: string;
  notes: string;
  /** 逻辑日 YYYY-MM-DD。只有协议 8 给，012 用 schedule 取代 */
  planned_day?: string;
  status: TodoStatus;
  completed_at: string | null;
  completed_day: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export type DayPeriod = "morning" | "afternoon" | "evening";

/** 协议 8 的时间写法：时刻、某时刻之前、时段。012 用 schedule 取代。 */
export type TodoTime =
  | { kind: "at"; value: string }
  | { kind: "before"; value: string }
  | { kind: "period"; value: DayPeriod };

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

/**
 * 时间、子任务与附件数量，见 010 变更包「接口清单」。
 * 后端总会给出；示例数据和测试可以只写用到的，所以保留可选。
 */
export interface TodoPendingFields {
  /** 以下到 tag_id 为止是 012 的字段，后端合进来之前只有示例数据会给 */
  schedule?: Schedule;
  /** 跟随父任务、借用子任务之后实际生效的时间，列表显示用这个 */
  effective?: Schedule;
  effective_from?: "self" | "parent" | "children";
  /** 空字符串 = 没有 */
  location?: string;
  /** 提前几分钟提醒，0 = 到点时，null = 不提醒 */
  remind_minutes?: number | null;
  /** 本地日期时间，不带时区 */
  remind_at?: string | null;
  tag_id?: string | null;
  time?: TodoTime | null;
  parent_id?: string | null;
  /** true = 子任务没有自己的日期，跟随父任务 */
  day_inherited?: boolean;
  /** 父任务的全部子任务，含以前完成的 */
  children?: TodoView[];
  link_count?: number;
  image_count?: number;
}

export interface TodoView extends Todo, TodoPendingFields {
  is_overdue: boolean;
  overdue_days: number;
  carried_forward: boolean;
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
  /** 只有协议 8 认，012 用 schedule 取代 */
  plannedDay?: string;
  links?: string[];
  /** 以下是 012 的字段 */
  schedule?: Schedule;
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
  /** 以下是 012 的字段 */
  schedule?: Schedule;
  location?: string;
  remindMinutes?: number | null;
  tagId?: string | null;
}
