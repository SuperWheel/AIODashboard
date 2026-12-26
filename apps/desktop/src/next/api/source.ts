import { invoke } from "@tauri-apps/api/core";
import type {
  CreateTodoParams,
  DayAgenda,
  DayCounts,
  Todo,
  TodoAttachment,
  TodoDetail,
  TodoHeatmap,
} from "./types";

export interface TodoSource {
  dayAgenda(day: string): Promise<DayAgenda>;
  monthSummary(month: string): Promise<DayCounts[]>;
  heatmap(weeks: number): Promise<TodoHeatmap>;
  show(id: string): Promise<TodoDetail>;
  create(params: CreateTodoParams): Promise<Todo>;
  createBatch(items: CreateTodoParams[]): Promise<Todo[]>;
  edit(
    id: string,
    patch: { title?: string; notes?: string; sortOrder?: number },
  ): Promise<Todo>;
  setDone(id: string, done: boolean): Promise<Todo>;
  move(id: string, day: string): Promise<Todo>;
  setDeleted(id: string, deleted: boolean): Promise<Todo>;
  attachLink(id: string, url: string, title?: string): Promise<TodoAttachment>;
  attachImage(id: string, file: string): Promise<TodoAttachment>;
  detach(attachmentId: string): Promise<TodoAttachment>;
  reorderAttachment(attachmentId: string, sortOrder: number): Promise<TodoAttachment>;
  readImage(sha256: string): Promise<Uint8Array>;
}

export const tauriTodoSource: TodoSource = {
  dayAgenda: (day) => invoke("todo_day_agenda", { day }),
  monthSummary: (month) => invoke("todo_month_summary", { month }),
  heatmap: (weeks) => invoke("todo_heatmap", { weeks }),
  show: (id) => invoke("todo_show", { id }),
  create: (params) => invoke("todo_create", { params }),
  createBatch: (items) => invoke("todo_create_batch", { items }),
  edit: (id, { title, notes, sortOrder }) =>
    invoke("todo_edit", { id, title, notes, sortOrder }),
  setDone: (id, done) => invoke("todo_set_done", { id, done }),
  move: (id, day) => invoke("todo_move", { id, day }),
  setDeleted: (id, deleted) => invoke("todo_set_deleted", { id, deleted }),
  attachLink: (id, url, title) => invoke("todo_attach_link", { id, url, title }),
  attachImage: (id, file) => invoke("todo_attach_image", { id, file }),
  detach: (id) => invoke("todo_detach", { id }),
  reorderAttachment: (id, sortOrder) =>
    invoke("todo_reorder_attachment", { id, sortOrder }),
  readImage: async (sha256) =>
    new Uint8Array(await invoke<number[]>("todo_read_image", { sha256 })),
};
