import type { SettingItem } from "../settings/catalog";
import type { SystemView } from "./controller";
import { groupEntries, hubValue, phaseText } from "./hub/grants";
import type { HubEntry } from "./hub/types";
import { SYSTEM_CALENDAR } from "./types";

const onOff = (on: boolean) => (on ? "已开启" : "已关闭");

/** 「连接」和「提醒」两组能搜到的几行。页面里没有显示的不列。 */
export function systemItems(view: SystemView, entries: readonly HubEntry[] | null, showTitle: boolean): SettingItem[] {
  const { calendar, reminder } = view;
  const { connected, rest } = groupEntries(entries ?? []);
  const items: SettingItem[] = [
    { key: "system", name: "管理连接", group: "system", value: hubValue(entries), row: "system" },
    ...[...connected, ...rest].map((entry): SettingItem => ({
      key: `connector_${entry.id}`, name: entry.name, group: "system", value: phaseText(entry.phase),
      row: `connector_${entry.id}`,
    })),
  ];
  const entry = entries?.find(({ id }) => id === SYSTEM_CALENDAR);
  if (calendar && entry?.phase === "connected") {
    const base = { group: "system", parent: entry.name } as const;
    const { show, assistant, needs_reselect: reselect, calendars } = calendar.settings;
    items.push(
      { ...base, key: "system_show", name: "在日历里显示系统日程", value: onOff(show), row: "system_show" },
      { ...base, key: "system_assistant", name: "让助手看系统日程", value: onOff(assistant), row: "system_assistant" },
    );
    if (calendar.state === "on" && !reselect) {
      items.push({
        ...base, key: "system_calendars", name: "更换日历", value: `已选 ${calendars.length} 个`, row: "system_calendars",
      });
    }
  }
  if (reminder?.supported) {
    items.push(
      {
        key: "reminder_access", name: "提醒通知", group: "reminder",
        value: reminder.access === "granted" ? "已开启" : "未开启", row: "reminder_access",
      },
      { key: "reminder_exact", name: "准时提醒", group: "reminder", value: reminder.exact ? "已开启" : "未开启", row: "reminder_exact" },
      { key: "reminder_show_title", name: "锁屏显示标题", group: "reminder", value: onOff(showTitle), row: "reminder_show_title" },
    );
  }
  return items;
}
