import { invoke } from "@tauri-apps/api/core";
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
  /** 逐日的日程，首尾都含，一次最多 62 天 */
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
  attachLink(id: string, url: string, title?: string): Promise<TodoAttachment>;
  attachImage(id: string, file: File): Promise<TodoAttachment>;
  detach(attachmentId: string): Promise<TodoAttachment>;
  reorderAttachment(attachmentId: string, sortOrder: number): Promise<TodoAttachment>;
  readImage(sha256: string): Promise<Uint8Array>;
}

export const tauriTodoSource: TodoSource = {
  dayAgenda: (day) => invoke("todo_day_agenda", { day }),
  // 这几个命令 012 才有，后端合进来之前会报「命令不存在」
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
  edit: async (id, { title, notes, sortOrder, ...later }) => {
    // 协议 8 的 todo_edit 不认 012 的字段，默默丢掉会让人以为存上了
    if (Object.values(later).some((value) => value !== undefined)) {
      throw new Error("后端还不支持修改时间、地点、提醒和标签");
    }
    return invoke("todo_edit", { id, title, notes, sortOrder });
  },
  setDone: (id, done) => invoke("todo_set_done", { id, done }),
  move: (id, day) => invoke("todo_move", { id, day }),
  setDeleted: (id, deleted) => invoke("todo_set_deleted", { id, deleted }),
  attachLink: (id, url, title) => invoke("todo_attach_link", { id, url, title }),
  // 现有命令只认磁盘上的路径，手机选图拿到的是内容，要等后端补
  attachImage: async () => {
    throw new Error("后端还不支持从这里添加图片");
  },
  detach: (id) => invoke("todo_detach", { id }),
  reorderAttachment: (id, sortOrder) =>
    invoke("todo_reorder_attachment", { id, sortOrder }),
  readImage: async (sha256) =>
    new Uint8Array(await invoke<number[]>("todo_read_image", { sha256 })),
};
