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
 * 后端还没有的字段，按 010 变更包「接口清单」草案写（分支 claude/todo-subtask-time-ca6b1b）。
 * 接口落地后去掉可选标记即可。
 */
export interface TodoPendingFields {
  time?: TodoTime | null;
  parent_id?: string | null;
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
