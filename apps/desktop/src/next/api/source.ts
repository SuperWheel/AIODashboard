import { invoke } from "@tauri-apps/api/core";
import { bytesOf } from "./fileBytes";
import type {
  CreateTodoParams,
  DayAgenda,
  DayCounts,
  Tag,
  Todo,
  TodoAttachment,
  TodoDetail,
  TodoHeatmap,
  TodoPatch,
  TodoView,
} from "./types";

export interface TodoSource {
  dayAgenda(day: string): Promise<DayAgenda>;
  /** 日期落在区间内的顶层待办，每条只列一次；缺省的一头不限 */
  range(from?: string, to?: string): Promise<TodoView[]>;
  /** 没有日期、也没完成的顶层待办 */
  undated(): Promise<TodoView[]>;
  /** 逐日的日程，首尾都含，一次最多 124 天 */
  calendar(from: string, to: string): Promise<DayAgenda[]>;
  tags(): Promise<Tag[]>;
  createTag(name: string, color: string): Promise<Tag>;
  monthSummary(month: string): Promise<DayCounts[]>;
  heatmap(weeks: number): Promise<TodoHeatmap>;
  show(id: string): Promise<TodoDetail>;
  create(params: CreateTodoParams): Promise<Todo>;
  createBatch(items: CreateTodoParams[]): Promise<Todo[]>;
  edit(id: string, patch: TodoPatch): Promise<Todo>;
  setDone(id: string, done: boolean): Promise<Todo>;
  move(id: string, day: string): Promise<Todo>;
  setDeleted(id: string, deleted: boolean): Promise<Todo>;
  /** 一次最多 500 条，有一条不成就全部不改 */
  setDeletedMany(ids: string[], deleted: boolean): Promise<Todo[]>;
  attachLink(id: string, url: string, title?: string): Promise<TodoAttachment>;
  attachImage(id: string, file: File): Promise<TodoAttachment>;
  detach(attachmentId: string): Promise<TodoAttachment>;
  reorderAttachment(attachmentId: string, sortOrder: number): Promise<TodoAttachment>;
  readImage(sha256: string): Promise<Uint8Array>;
}

export const tauriTodoSource: TodoSource = {
  dayAgenda: (day) => invoke("todo_day_agenda", { day }),
  range: (from, to) => invoke("todo_range", { from, to }),
  undated: () => invoke("todo_undated"),
  calendar: (from, to) => invoke("todo_calendar", { from, to }),
  tags: () => invoke("tag_list"),
  createTag: (name, color) => invoke("tag_create", { name, color }),
  monthSummary: (month) => invoke("todo_month_summary", { month }),
  heatmap: (weeks) => invoke("todo_heatmap", { weeks }),
  show: (id) => invoke("todo_show", { id }),
  create: (params) => invoke("todo_create", { params }),
  createBatch: (items) => invoke("todo_create_batch", { items }),
  edit: (id, patch) => invoke("todo_edit", { id, patch }),
  setDone: (id, done) => invoke("todo_set_done", { id, done }),
  move: (id, day) => invoke("todo_move", { id, day }),
  setDeleted: (id, deleted) => invoke("todo_set_deleted", { id, deleted }),
  setDeletedMany: (ids, deleted) => invoke("todo_set_deleted_many", { ids, deleted }),
  attachLink: (id, url, title) => invoke("todo_attach_link", { id, url, title }),
  attachImage: async (id, file) =>
    invoke("todo_attach_image_bytes", {
      id,
      bytes: await bytesOf(file),
      title: file.name,
    }),
  detach: (id) => invoke("todo_detach", { id }),
  reorderAttachment: (id, sortOrder) =>
    invoke("todo_reorder_attachment", { id, sortOrder }),
  readImage: async (sha256) =>
    new Uint8Array(await invoke<number[]>("todo_read_image", { sha256 })),
};
