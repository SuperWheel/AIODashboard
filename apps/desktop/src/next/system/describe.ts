import type { SettingItem } from "../settings/catalog";
import type { SystemView } from "./controller";
import type { ConnectorInfo, ConnectorState, ReminderStatus } from "./types";

export const STATE_TEXT: Record<ConnectorState, string> = {
  off: "未开启",
  on: "已开启",
  needs_permission: "需要授权",
  mobile_only: "只在手机上可用",
  error: "出错",
  unsupported: "还不支持",
};

export const needsCare = (state: ConnectorState) => state === "needs_permission" || state === "error";

/** 设置页那一行的取值。先说要处理的，再说开着的。 */
export function describeSystem({ connectors, calendar }: Pick<SystemView, "connectors" | "calendar">): string {
  if (!connectors) return "";
  if (calendar?.settings.show && calendar.settings.needs_reselect) return "要重新选日历";
  const bad = connectors.find(({ state }) => needsCare(state));
  if (bad) return `${bad.name}${STATE_TEXT[bad.state]}`;
  const on = connectors.filter(({ state }) => state === "on");
  if (on.length > 0) return on.length === 1 ? `${on[0].name}已开启` : `已开启 ${on.length} 项`;
  return connectors.some(({ state }) => state === "off") ? STATE_TEXT.off : STATE_TEXT.mobile_only;
}

/** 说明后面跟上补充的话。右边已经写了状态，补充的话里重复的那一句不要。 */
export function connectorDetail({ summary, note, state }: ConnectorInfo): string {
  const text = note?.trim() ?? "";
  const status = STATE_TEXT[state];
  const extra = text === status ? "" : text.startsWith(`${status}。`) ? text.slice(status.length + 1) : text;
  if (!extra || extra === summary) return summary;
  const end = /[。！？]$/.test(summary) ? "" : "。";
  return `${summary}${end}${extra}`;
}

export function notificationText(status: ReminderStatus): { detail: string; value: string } {
  return status.access === "granted"
    ? { detail: "到时间弹出通知，开了闹钟提醒的待办会响", value: "已开启" }
    : { detail: "通知没有打开，现在不会提醒", value: "" };
}

const onOff = (on: boolean) => (on ? "已开启" : "已关闭");

/** 能搜到的几行。子页里没有显示的不列。 */
export function systemItems(view: SystemView, showTitle: boolean): SettingItem[] {
  // 子页和分组同名，不再写 parent，免得出现「系统连接 · 系统连接」
  const base = { group: "system" } as const;
  const { connectors, calendar, reminder } = view;
  const items: SettingItem[] = [
    { key: "system", name: "系统连接", group: "system", value: describeSystem(view), row: "system" },
    ...(connectors ?? []).map((c): SettingItem => ({
      ...base, key: `connector_${c.id}`, name: c.name, value: STATE_TEXT[c.state],
      row: `connector_${c.id}`,
    })),
  ];
  if (calendar && calendar.state !== "mobile_only") {
    const { show, assistant } = calendar.settings;
    items.push(
      { ...base, key: "system_show", name: "在日历里显示系统日程", value: onOff(show), row: "system_show" },
      {
        ...base, key: "system_assistant", name: "让助手看系统日程",
        value: onOff(assistant), row: "system_assistant",
      },
    );
    if (calendar.state === "on" && !calendar.settings.needs_reselect) {
      items.push({
        ...base, key: "system_calendars", name: "更换日历",
        value: `已选 ${calendar.settings.calendars.length} 个`, row: "system_calendars",
      });
    }
  }
  if (reminder?.supported) {
    items.push(
      {
        ...base, key: "reminder_access", name: "提醒通知",
        value: reminder.access === "granted" ? "已开启" : "未开启", row: "reminder_access",
      },
      { ...base, key: "reminder_exact", name: "准时提醒", value: reminder.exact ? "已开启" : "未开启", row: "reminder_exact" },
      { ...base, key: "reminder_show_title", name: "锁屏显示标题", value: onOff(showTitle), row: "reminder_show_title" },
    );
  }
  return items;
}
