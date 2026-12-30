import dingtalk from "./dingtalk.png";
import googleCalendar from "./google_calendar.png";

/** 随应用内置的图标，来源见 SOURCES.md。brands 按手机品牌换图，键写小写。 */
export interface IconSet {
  default: string;
  brands?: Record<string, string>;
}

/** 连接的编号 → 图标。没有的由界面画底栏同款字形。 */
export const ICONS: Record<string, IconSet> = {
  system_calendar: { default: googleCalendar },
  dingtalk: { default: dingtalk },
};

export function iconFor(id: string, brand = "", icons = ICONS): string | null {
  const set: IconSet | undefined = icons[id];
  return set?.brands?.[brand.trim().toLowerCase()] ?? set?.default ?? null;
}
