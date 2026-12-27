import type {
  AssistantPage,
  DraftItem,
  LocalDateTime,
  LocalDay,
  SessionSummary,
  TodoWhen,
} from "./client";
import type { DraftState } from "./state";

// 用本地年月日比较自然日，避免夏令时切换产生 23 或 25 小时的一天。
function dayNumber(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

// 相隔半年以内只写月日不会有歧义，跨年那几周也不带年份。
function calendarDate(date: Date, now: Date): string {
  const far = Math.abs(dayNumber(date) - dayNumber(now)) > 183;
  const year = far && date.getFullYear() !== now.getFullYear() ? `${date.getFullYear()}年` : "";
  return `${year}${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatDay(day: LocalDay, now: Date): string {
  const date = new Date(`${day}T00:00`);
  const diff = dayNumber(date) - dayNumber(now);
  if (diff === -1) return "昨天";
  if (diff === 0) return "今天";
  if (diff === 1) return "明天";
  if (diff === 2) return "后天";
  if (diff >= 3 && diff <= 6) return `周${"日一二三四五六"[date.getDay()]}`;
  return calendarDate(date, now);
}

const periods = { morning: "上午", afternoon: "下午", evening: "晚上" };

export function formatWhen(when: TodoWhen, now: Date): string {
  const day = formatDay(when.day, now);
  if (when.time) return `${day} ${when.time}${when.relation === "before" ? " 前" : ""}`;
  return when.period ? day + periods[when.period] : day;
}

export function formatDateTime(dt: LocalDateTime, now: Date): string {
  const [day, time] = dt.split("T");
  return formatWhen({ day, time }, now);
}

export function formatDuration(start: LocalDateTime, end: LocalDateTime): string {
  const total = (Date.parse(end) - Date.parse(start)) / 60_000;
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (!hours) return `${minutes} 分钟`;
  return minutes ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`;
}

function counts(items: readonly DraftItem[]) {
  let todos = 0;
  let events = 0;
  let updates = 0;
  for (const item of items) {
    if (item.op === "update") updates++;
    else if (item.kind === "todo") todos++;
    else events++;
  }
  const created: string[] = [];
  if (todos) created.push(`${todos} 条待办`);
  if (events) created.push(`${events} 个日程`);
  return { created, updates };
}

export function draftCounts(items: readonly DraftItem[]): string {
  const { created, updates } = counts(items);
  if (updates) created.push(`改 ${updates} 条`);
  return created.join(" · ");
}

export function committedTitle(items: readonly DraftItem[]): string {
  const { created, updates } = counts(items);
  if (!created.length) return updates ? `已改 ${updates} 条` : "";
  return `已加入 ${created.join("、")}` + (updates ? `，改了 ${updates} 条` : "");
}

export function pickedItems({ draft, excluded }: DraftState): DraftItem[] {
  if (draft.kind === "navigate") return [];
  return draft.items.filter((item) => !excluded.includes(item.item_id));
}

const pages = {
  overview: "总览",
  todo: "待办",
  calendar: "日历",
  stats: "统计",
  settings: "设置",
};

export function pageName(page: AssistantPage): string {
  return pages[page];
}

export function groupSessions(sessions: readonly SessionSummary[], now: Date) {
  const today = dayNumber(now);
  const groups: { label: string; sessions: SessionSummary[] }[] = [];
  const sorted = sessions.map((session) => ({ session, date: new Date(session.updated_at) }));
  sorted.sort((a, b) => a.date.getTime() - b.date.getTime());
  for (const { session, date } of sorted) {
    const age = today - dayNumber(date);
    const label = age > 1 ? "更早" : age === 1 ? "昨天" : "今天";
    const last = groups[groups.length - 1];
    if (last?.label === label) last.sessions.push(session);
    else groups.push({ label, sessions: [session] });
  }
  return groups;
}

export function sessionTime(updated_at: string, now: Date): string {
  const date = new Date(updated_at);
  if (dayNumber(now) - dayNumber(date) > 1) return calendarDate(date, now);
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}
