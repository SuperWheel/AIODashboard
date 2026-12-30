import type { Preferences } from "./types";

export type GroupKey = "sync" | "appearance" | "assistant" | "todo" | "system" | "reminder" | "about";

export const GROUPS: Record<GroupKey, string> = {
  sync: "同步",
  appearance: "外观",
  assistant: "助手",
  todo: "待办",
  system: "连接",
  reminder: "提醒",
  about: "关于",
};

export type RowKey =
  | "status"
  | "server"
  | "token"
  | "accent"
  | "theme"
  | "model_service"
  | "model"
  | "thinking"
  | "hold_to_talk"
  | "confirm"
  | "assistant_host"
  | "week_start"
  | "late_reminder"
  | "system"
  // 在连接页里
  | `connector_${string}`
  // system_ 开头的在系统日历的详情里
  | "system_show"
  | "system_calendars"
  | "system_assistant"
  | "system_export"
  | `system_export_${string}`
  | "system_days"
  | "system_days_count"
  | "reminder_access"
  | "reminder_exact"
  | "reminder_show_title"
  | "app"
  | "version"
  | "export"
  | "classic";

/** 这一行在连接页或它的详情里，要打开子页才看得到 */
export const inHubPage = (row: RowKey) => /^(connector|system)_/.test(row);
/** 这一行在系统日历的详情里 */
export const inCalendarDetail = (row: RowKey) => row.startsWith("system_");

/** 一条能被搜到的设置。 */
export interface SettingItem {
  key: string;
  name: string;
  group: GroupKey;
  /** 在分组之下还挂在哪一行里，比如「立即同步」在「状态」那一行 */
  parent?: string;
  value: string;
  /** 点结果后跳到哪一行 */
  row: RowKey;
}

export const THEMES: { key: Preferences["theme"]; name: string }[] = [
  { key: "light", name: "浅色" },
  { key: "dark", name: "深色" },
  { key: "system", name: "跟随系统" },
];

/** 助手只会在本机运行。偏好里的 assistant_host 留着，等能在同步服务器上运行再用。 */
export const ASSISTANT_RUNS_ON = "这台设备";

export const WEEK_STARTS: { key: Preferences["week_start"]; name: string }[] = [
  { key: 0, name: "周一" },
  { key: 6, name: "周日" },
];

export const APP_NAME = "AIOlist（艾欧清单）";

export function nameOf<K>(options: { key: K; name: string }[], key: K): string {
  return options.find((o) => o.key === key)?.name ?? "";
}

const onOff = (on: boolean) => (on ? "已开启" : "已关闭");

export function buildCatalog(input: {
  preferences: Preferences;
  accentName: string;
  syncValue: string;
  server: string;
  tokenSet: boolean;
  version: string;
  classic: boolean;
  /** 能不能导出全部数据 */
  exports?: boolean;
  /** 模型服务三行的取值 */
  model?: { service: string; model: string; thinking: string };
  /** 「连接」「提醒」两组，和连接页、详情里的几行 */
  system?: SettingItem[];
}): SettingItem[] {
  const { preferences: p, model } = input;
  const items: SettingItem[] = [
    { key: "status", name: "状态", group: "sync", value: input.syncValue, row: "status" },
    { key: "sync_now", name: "立即同步", group: "sync", parent: "状态", value: "", row: "status" },
    { key: "server", name: "同步服务器", group: "sync", value: input.server, row: "server" },
    {
      key: "token",
      name: "访问令牌",
      group: "sync",
      value: input.tokenSet ? "已保存" : "未设置",
      row: "token",
    },
    { key: "accent", name: "主题色", group: "appearance", value: input.accentName, row: "accent" },
    {
      key: "theme",
      name: "明暗",
      group: "appearance",
      value: nameOf(THEMES, p.theme),
      row: "theme",
    },
    {
      key: "model_service",
      name: "模型服务",
      group: "assistant",
      value: model?.service ?? "",
      row: "model_service",
    },
    { key: "model", name: "模型", group: "assistant", value: model?.model ?? "", row: "model" },
    {
      key: "thinking",
      name: "思考强度",
      group: "assistant",
      value: model?.thinking ?? "",
      row: "thinking",
    },
    {
      key: "hold_to_talk",
      name: "长按小球说话",
      group: "assistant",
      value: onOff(p.hold_to_talk),
      row: "hold_to_talk",
    },
    {
      key: "confirm",
      name: "动手前先让我确认",
      group: "assistant",
      value: "始终开启",
      row: "confirm",
    },
    {
      key: "assistant_host",
      name: "助手在哪里运行",
      group: "assistant",
      value: ASSISTANT_RUNS_ON,
      row: "assistant_host",
    },
    {
      key: "week_start",
      name: "每周第一天",
      group: "todo",
      value: nameOf(WEEK_STARTS, p.week_start),
      row: "week_start",
    },
    {
      key: "late_reminder",
      name: "顺延提醒",
      group: "todo",
      value: onOff(p.late_reminder),
      row: "late_reminder",
    },
    ...(input.system ?? []),
    { key: "app", name: "应用", group: "about", value: APP_NAME, row: "app" },
    { key: "version", name: "版本", group: "about", value: input.version, row: "version" },
  ];
  if (input.exports) {
    items.push({ key: "export", name: "导出我的数据", group: "about", value: "", row: "export" });
  }
  if (input.classic) {
    items.push({ key: "classic", name: "回到经典界面", group: "about", value: "", row: "classic" });
  }
  return items;
}
