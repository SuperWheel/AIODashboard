/**
 * 待办命令的线上类型，字段名与 Rust serde 输出一致（snake_case）。
 * 来源：crates/dashboard-domain/src/todo.rs、crates/dashboard-core/src/todo_view.rs。
 */
export type TodoStatus = "open" | "done";

export interface Todo {
  id: string;
  title: string;
  notes: string;
  /** 逻辑日 YYYY-MM-DD */
  planned_day: string;
  status: TodoStatus;
  completed_at: string | null;
  completed_day: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** 待办的时间：时刻、某时刻之前、时段。 */
export type TodoTime =
  | { kind: "at"; value: string }
  | { kind: "before"; value: string }
  | { kind: "period"; value: "morning" | "afternoon" | "evening" };

/**
 * 时间、子任务与附件数量，见 010 变更包「接口清单」。
 * 后端总会给出；示例数据和测试可以只写用到的，所以保留可选。
 */
export interface TodoPendingFields {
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
  plannedDay?: string;
  links?: string[];
}
