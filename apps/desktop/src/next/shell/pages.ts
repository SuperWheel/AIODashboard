export type PageKey = "home" | "todo" | "calendar" | "stats" | "settings";

export const PAGES: { key: PageKey; label: string }[] = [
  { key: "home", label: "总览" },
  { key: "todo", label: "待办" },
  { key: "calendar", label: "日历" },
  { key: "stats", label: "统计" },
  { key: "settings", label: "设置" },
];
