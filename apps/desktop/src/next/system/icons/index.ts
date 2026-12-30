import dingtalk from "./dingtalk.png";
import systemCalendar from "./system_calendar.png";

/** 连接的编号 → 随应用内置的图标，来源见 SOURCES.md。没有的由界面画底栏同款字形。 */
export const ICONS: Record<string, string> = {
  system_calendar: systemCalendar,
  dingtalk,
};

export const iconFor = (id: string): string | null => ICONS[id] ?? null;
