import type { TodoRepeat } from "../api/types";
import type { Access, SystemCalendar, SystemEvent } from "./types";

/** 写进系统日历的命令输出，字段名与 020 design.md「写入侧的界面命令」、024 design.md「接口约定」一致。 */
export interface ItemRef {
  kind: "todo" | "special_day";
  id: string;
}

/** 标题只在内存里用，不能写进本机存储和日志 */
export interface ExportItem extends ItemRef {
  title: string;
  day: string | null;
  time: string | null;
  repeat: boolean;
}

export type ExportState = "off" | "on" | "needs_permission" | "paused" | "error" | "mobile_only";
/** empty：整个日历读到 0 条；disconnected：日历或账号不在了；unavailable：读取出错；dingtalk：写到的是钉钉的日历 */
export type ExportPause = "empty" | "disconnected" | "unavailable" | "dingtalk";
export type ConflictField = "title" | "time" | "location" | "repeat" | "remind";

export interface ExportConflict {
  id: string;
  item: ExportItem;
  field: ConflictField;
  /** 这两个都是能直接显示的文字 */
  ours: string;
  system: string;
  created_at: string;
}

export interface ExportStatus {
  state: ExportState;
  paused: ExportPause | null;
  /** 没开启为 null */
  calendar: SystemCalendar | null;
  /** 写好的提醒交给系统日历弹；为假时仍由 AIOlist 弹 */
  system_rings: boolean;
  linked: number;
  waiting: number;
  failed: number;
  /** 一次不见了 3 条以上，等用户决定 */
  missing: ExportItem[];
  /** 在别的设备上删了、原有日程等本机确认的 */
  deletes: ExportItem[];
  conflicts: ExportConflict[];
  notes: { item: ExportItem; note: string }[];
  /** 写入开着时，还没写进去也没被用户排除的条数 */
  unwritten: number;
  /** 以前写进去的待办还剩几条，写入关着也给 */
  withdraw: number;
  /** 「读入特殊日」开没开、读入了几个 */
  days: { on: boolean; count: number };
}

export interface ExportPreview {
  /** 默认日历定不下来时，token 和 calendar 是 null，从 choices 里选一个再取 */
  token: string | null;
  calendar: SystemCalendar | null;
  choices: SystemCalendar[];
  /** 默认日历是钉钉的，写不了。choices 里没有它 */
  blocked: "dingtalk" | null;
  write: ExportItem[];
  with_reminders: number;
  skipped: { item: ExportItem; reason: string }[];
  duplicates: { item: ExportItem; matches: string[] }[];
  /** 以前写过、这次接着用的条数 */
  claims: number;
  /** 关闭期间在 AIOlist 删掉、系统日历里还留着的条数 */
  remove: number;
}

/** 某一条和系统日历的关系 */
export interface ExportItemInfo {
  linked: boolean;
  origin: "aiolist" | "system" | null;
  note: string | null;
  /** 读回的闹钟开关，null 是没有 */
  alarm: boolean | null;
  /** 这台手机有没有闹钟提醒 */
  alarm_supported: boolean;
  /** 到时间由谁弹 */
  reminded_by: "system" | "aiolist" | "none";
}

export interface EventDetail {
  /** 对应当时看到的内容，变了就失效 */
  token: string;
  title: string;
  day: string;
  time: string | null;
  calendar_name: string;
  writable: boolean;
  /** 钉钉的日程，要改要删都得到钉钉里 */
  dingtalk: boolean;
  has_guests: boolean;
  repeating: boolean;
  /** 为假时只能选「只这一次」 */
  series: boolean;
  can_delete: boolean;
  form: EventForm;
  can_edit: boolean;
  edit_reason: "calendar_readonly" | "calendar_dingtalk" | null;
  /** 规则 AIOlist 表达不了：改整个系列时，时间和重复不能动 */
  rule_locked: boolean;
  /** 有 AIOlist 表达不了的提醒：提醒不能动 */
  remind_locked: boolean;
}

/** 编辑面板的内容，日期是打开的那一次 */
export interface EventForm {
  title: string;
  location: string;
  all_day: boolean;
  start_day: string;
  start_time: string | null;
  /** 含当天 */
  end_day: string;
  end_time: string | null;
  /** 提前几分钟；全天的从当天 09:00 往前算 */
  reminders: number[];
  repeat: TodoRepeat;
  repeat_interval: number;
  repeat_weekdays: number[];
}

export type EventScope = "once" | "series";

export type EditResult =
  /** changed：系统日历存下的和提交的不一样的字段名 */
  | { saved: true; changed: string[] }
  | { saved: false; reason: "calendar_guests" | "calendar_readonly" | "calendar_dingtalk" | "calendar_permission" };

export interface WithdrawPreview {
  /** 没有可以撤回的为 null */
  token: string | null;
  items: { id: string; title: string; day: string | null; time: string | null; repeat: boolean; calendar_name: string }[];
  /** 撤不回的和原因 */
  kept: { title: string; reason: "calendar_guests" | "calendar_readonly" | "calendar_dingtalk" | "identity" }[];
}

export interface FoundDay {
  key: string;
  name: string;
  kind: "birthday" | "anniversary";
  day: string;
  calendar_name: string;
  readonly: boolean;
  /** 会和哪个已有的特殊日合并 */
  matches: string | null;
}

export interface DaysPreview {
  /** 不是 granted 时 token 为 null */
  access: Access;
  token: string | null;
  items: FoundDay[];
}

export interface ExportSource {
  exportStatus(): Promise<ExportStatus>;
  /** 会弹出系统的权限窗口，只在用户打开「写进系统日历」时调用 */
  requestExport(): Promise<{ access: Access; write: Access }>;
  previewExport(calendarId?: string): Promise<ExportPreview>;
  /** 清单和当初看到的不一样时报错 preview_changed */
  confirmExport(token: string, include: ItemRef[]): Promise<ExportStatus>;
  disableExport(mode: "keep" | "clear"): Promise<ExportStatus>;
  /** 没开启时什么都不做 */
  syncExport(): Promise<{ deleted: ExportItem[]; changed: boolean; status: ExportStatus }>;
  decideMissing(items: ItemRef[], choice: "delete" | "rewrite"): Promise<ExportStatus>;
  rewriteExport(): Promise<ExportStatus>;
  restoreDeleted(items: ItemRef[]): Promise<ExportStatus>;
  revertConflict(id: string): Promise<ExportStatus>;
  exportItem(kind: ItemRef["kind"], id: string): Promise<ExportItemInfo>;
  eventDetail(event: Pick<SystemEvent, "event_id" | "calendar_id" | "begin">): Promise<EventDetail>;
  convertEvent(token: string, scope: EventScope): Promise<{ id: string }>;
  /** guestsConfirmed：用户知道可能会通知参与人，仍然要删 */
  deleteEvent(token: string, scope: EventScope, guestsConfirmed: boolean): Promise<{ deleted: boolean; reason: string | null }>;
  /** 打开以后系统里又变过，报错 preview_changed；规则锁定时改了时间，报错 rule_locked */
  editEvent(token: string, scope: EventScope, form: EventForm, guestsConfirmed: boolean): Promise<EditResult>;
  confirmDeletes(items: ItemRef[]): Promise<ExportStatus>;
  /** 同一批里选「保留原日程」的：只解除关联，之后不再问 */
  keepOriginals(items: ItemRef[]): Promise<ExportStatus>;
  previewWithdraw(): Promise<WithdrawPreview>;
  withdrawTodos(token: string): Promise<{ removed: number; failed: number; status: ExportStatus }>;
  /** 会弹出系统的权限窗口，只在用户打开「读入特殊日」时调用 */
  previewDays(): Promise<DaysPreview>;
  /** skip 是去掉勾选的，以后也不再读入 */
  confirmDays(token: string, skip: string[]): Promise<ExportStatus>;
  disableDays(mode: "keep" | "remove"): Promise<ExportStatus>;
}

export const itemKey = ({ kind, id }: ItemRef) => `${kind}:${id}`;
/** 交给命令的只有类型和编号，标题不用再传一遍 */
export const itemRef = ({ kind, id }: ItemRef): ItemRef => ({ kind, id });
