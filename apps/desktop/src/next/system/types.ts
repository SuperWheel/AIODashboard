import type { ExportSource } from "./exportTypes";

/** 系统连接和提醒的命令输出，字段名与 020 design.md 的「接口约定」一致。 */
export type ConnectorState =
  | "off" | "on" | "needs_permission" | "mobile_only" | "error" | "unsupported";

/** blocked：系统不再弹窗，只能去系统设置打开 */
export type Access = "granted" | "unasked" | "denied" | "blocked";

export interface ConnectorInfo {
  id: string;
  name: string;
  /** 一句说明 */
  summary: string;
  state: ConnectorState;
  /** 现在这个状态要补充的话 */
  note: string | null;
}

export interface ConnectorSettings {
  /** 在日历里显示系统日程 */
  show: boolean;
  /** 让助手看系统日程 */
  assistant: boolean;
  /** 已选日历的编号 */
  calendars: string[];
  /** 选过的日历对不上了，重新选之前不会读 */
  needs_reselect: boolean;
}

export interface ConnectorDetail extends ConnectorInfo {
  settings: ConnectorSettings;
}

export type ConnectorPatch = Partial<Pick<ConnectorSettings, "show" | "assistant" | "calendars">>;

export interface SystemCalendar {
  id: string;
  account_type: string;
  account_name: string;
  name: string;
  /** #rrggbb */
  color: string;
  writable: boolean;
  visible: boolean;
  primary: boolean;
  /** 钉钉的日历。为真时 writable 一定是 false */
  dingtalk: boolean;
}

export interface CalendarList {
  access: Access;
  calendars: SystemCalendar[];
  /** 建议预先勾上的 */
  suggested: string[];
}

/** 系统日历里的一条日程。只在内存里用，不能写进本机存储和日志 */
export interface SystemEvent {
  /** 重复日程的每一次各有一个 */
  key: string;
  event_id: string;
  calendar_id: string;
  calendar_name: string;
  title: string;
  location: string | null;
  /** #rrggbb */
  color: string;
  all_day: boolean;
  start_day: string;
  start_time: string | null;
  /** 含当天 */
  end_day: string;
  end_time: string | null;
  /** 毫秒 */
  begin: number;
  end: number;
  state: "upcoming" | "now" | "ended";
}

export interface CalendarRange {
  state: ConnectorState;
  events: SystemEvent[];
}

export interface ReminderStatus {
  /** 电脑上为 false */
  supported: boolean;
  access: Access;
  /** 有没有「闹钟和提醒」权限 */
  exact: boolean;
  scheduled: number;
  next: string | null;
}

export interface MissedReminders {
  count: number;
  titles: string[];
}

export type SettingsKind = "app" | "notification" | "exact_alarm";

export interface SystemSource extends ExportSource {
  connectors(): Promise<ConnectorInfo[]>;
  connector(id: string): Promise<ConnectorDetail>;
  setConnector(id: string, patch: ConnectorPatch): Promise<ConnectorDetail>;
  /** 会弹出系统的权限窗口，只在用户打开开关时调用 */
  requestCalendar(): Promise<Access>;
  calendars(): Promise<CalendarList>;
  /** 首尾都含，最多 MAX_RANGE_DAYS 天 */
  events(from: string, to: string): Promise<CalendarRange>;
  openEvent(event: Pick<SystemEvent, "event_id" | "begin" | "end">): Promise<void>;
  openSettings(kind: SettingsKind): Promise<void>;
  reminderStatus(): Promise<ReminderStatus>;
  /** 会弹出系统的权限窗口 */
  requestReminder(): Promise<ReminderStatus>;
  /** 重算并重新登记 */
  refreshReminders(): Promise<ReminderStatus>;
  /** 取过就清掉 */
  takeMissed(): Promise<MissedReminders>;
  /** 点通知打开的应用内地址，取过就清掉 */
  takeOpened(): Promise<string | null>;
}

export const SYSTEM_CALENDAR = "system_calendar";
export const MAX_RANGE_DAYS = 62;
