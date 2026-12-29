import type { Schedule } from "../api/types";
import type { CardField, CardItem, CardTag, SessionSummary } from "./client";
import { scheduleOf } from "./client";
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

export function formatDay(day: string, now: Date): string {
  const date = new Date(`${day}T00:00`);
  const diff = dayNumber(date) - dayNumber(now);
  if (diff === -1) return "昨天";
  if (diff === 0) return "今天";
  if (diff === 1) return "明天";
  if (diff === 2) return "后天";
  if (diff >= 3 && diff <= 6) return `周${"日一二三四五六"[date.getDay()]}`;
  return calendarDate(date, now);
}

/** 023 去掉了时段，存着的旧卡片里还有。读旧数据只在这里认，新写法里不会出现 */
const OLD_PERIODS = new Map([["morning", "上午"], ["afternoon", "下午"], ["evening", "晚上"]]);
const oldPeriod = (start: object) => OLD_PERIODS.get(String((start as { period?: unknown }).period)) ?? "";

/** 时间按今天重新写：后端给的文字是年月日，而且读旧会话时「明天」会过期。 */
export function formatSchedule({ start, end, all_day }: Schedule, now: Date): string {
  const day = start?.day ?? end?.day;
  if (!day) return "没有日期";
  const name = formatDay(day, now);
  // 起止不在同一天，两头都要写
  if (start?.day && end?.day && end.day !== start.day) {
    const from = formatSchedule({ start, end: null, all_day: false }, now);
    return `${from} 至 ${formatDay(end.day, now)}${end.time ? ` ${end.time}` : ""}`;
  }
  if (all_day) return `${name} 全天`;
  if (!start) return end?.time ? `${name} ${end.time} 到期` : `${name}到期`;
  if (start.time) return `${name} ${start.time}${end?.time ? `–${end.time}` : ""}`;
  return name + oldPeriod(start);
}

export function formatDuration(start: string, end: string): string {
  const total = (Date.parse(end) - Date.parse(start)) / 60_000;
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (!hours) return `${minutes} 分钟`;
  return minutes ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`;
}

/** 起止都有钟点的按日程的样子画：右边写时长，下面写开始和结束。 */
export function itemRange(item: CardItem, now: Date) {
  const schedule = scheduleOf(item);
  const { start, end } = schedule ?? {};
  if (!start?.day || !start.time || !end?.time || schedule?.all_day) return null;
  const endDay = end.day ?? start.day;
  return {
    start: `${formatDay(start.day, now)} ${start.time.slice(0, 5)}`,
    end: `${formatDay(endDay, now)} ${end.time.slice(0, 5)}`,
    duration: formatDuration(`${start.day}T${start.time}`, `${endDay}T${end.time}`),
  };
}

/** 真实存在的日期。2 月 30 日这种不能悄悄换成 3 月 2 日 */
function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** 后端写好的文字里的年月日换成平常的说法：「2026-12-30 15:00 至 2026-12-30 16:00」→「明天 15:00–16:00」 */
export function readable(text: string, now: Date): string {
  return text
    .replace(/(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) 至 \1 (\d{2}:\d{2})/g, "$1 $2–$3")
    .replace(/(\d{4}-\d{2}-\d{2})( (?=[上下晚]|安排|到期))?/g, (all, day: string) => (isDay(day) ? formatDay(day, now) : all));
}

function written(type: CardField["type"], value: unknown, text: string, now: Date): string {
  if (type === "schedule" && value && typeof value === "object") return formatSchedule(value as Schedule, now);
  if (type === "day" && typeof value === "string" && isDay(value)) return calendarDate(new Date(`${value}T00:00`), now);
  return text;
}

export const fieldText = (f: CardField, now: Date) => written(f.type, f.value, f.text, now);
export const fieldBefore = (f: CardField, now: Date) => f.before_text && written(f.type, f.before, f.before_text, now);

/** 只有到期时间的，那一行就叫「到期」 */
const isDue = (value: unknown) => {
  const { start, end } = (value ?? {}) as Partial<Schedule>;
  return !start && Boolean(end?.day);
};

/** 单项卡里的一行。待办的时间叫「到期」，右边就不再写这两个字；换了类型的照旧叫「时间」。 */
export function fieldLine(f: CardField, now: Date) {
  const due = f.type === "schedule" && isDue(f.value) && (!f.before || isDue(f.before));
  const plain = (text: string | null | undefined) => (due ? text?.replace(/ ?到期$/, "") : text);
  return { label: due ? "到期" : f.label, text: plain(fieldText(f, now)), before: plain(fieldBefore(f, now)) };
}

/** 清单里标题右边的那几个字。新建的没有日期就不写。 */
export function itemTime(item: CardItem, now: Date): string | null {
  const field = item.fields.find((f) => f.type === "schedule" || f.type === "day");
  if (!field) return null;
  const schedule = scheduleOf(item);
  const undated = schedule && !schedule.start?.day && !schedule.end?.day;
  return undated && !field.before_text ? null : fieldText(field, now);
}

/** 标题、时间改动前是什么样，写在「原来」后面。标签和其他明细另有一行 */
export function itemBefore(item: CardItem, now: Date): string | null {
  return item.fields.flatMap((f) => (isDetail(f) || f.type === "tag" ? [] : fieldBefore(f, now) ?? [])).join(" · ") || null;
}

/** 去哪里的名字。日期只会出现在日历的地址里，别的名字可能是用户写的标题，原样显示。 */
export const linkLabel = ({ url, label }: { url: string; label: string }, now: Date) =>
  url.startsWith("aiolist://calendar") ? readable(label, now) : label;

/** 类型已经写在标题里（新建生日、新建日程），不用再占一行；换了类型的要写 */
export const isNamedKind = (f: CardField, item: CardItem) =>
  !f.before_text && (f.text === item.tag || (f.key === "kind" && f.text === item.object));

const isPick = (f: CardField) => f.type === "choice" || f.type === "color";

/** 标题、时间、标签之外的明细：提醒、地点、备注、链接、子任务…… */
const isDetail = (f: CardField) => isPick(f) || (f.type === "text" && f.key !== "title" && f.key !== "name");

/** 改了哪几项明细，清单里逐行写「改前 → 改后」。「完成」这个动作已经说明了状态，不用再写。 */
export const itemPicks = (item: CardItem) =>
  item.fields.filter((f) => isDetail(f) && f.before_text && f.text !== `已${item.verb}`);

/** 新带上的明细，清单里接着写在标题下面。标题和类型已经在上面了 */
export const itemExtras = (item: CardItem) =>
  item.fields.filter((f) => isDetail(f) && !f.before_text && f.text !== item.title && !isNamedKind(f, item));

/** 写入之后那一行里的名字。几项设置是一条，写改了哪几项。 */
export const itemName = (item: CardItem) =>
  item.object === "设置" && item.fields.length > 0 ? item.fields.map((f) => f.label).join(" · ") : item.title;

export const isColor = (value: unknown): value is string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

/** 标签字段里的标签；没有标签或写法不对时为 null */
export function tagOf(value: unknown): CardTag | null {
  const tag = value as CardTag | null | undefined;
  return typeof tag?.name === "string" && isColor(tag.color) ? tag : null;
}

function tally(items: readonly CardItem[], key: (item: CardItem) => string, weight = (_: CardItem) => 1) {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + weight(item));
  return [...counts];
}

/** 新建的总写在前面 */
const byVerb = (items: readonly CardItem[]) =>
  tally(items, (item) => item.verb).sort(([a], [b]) => Number(b === "新建") - Number(a === "新建"));

/** 「新建 2 · 修改 1」 */
export function draftCounts(items: readonly CardItem[]): string {
  return byVerb(items).map(([verb, n]) => `${verb} ${n}`).join(" · ");
}

const UNITS = new Map([["待办", "条"], ["日程", "条"], ["设置", "项"]]);

/** 「已加入 2 条待办、1 个特殊日，已修改 1 条待办」 */
export function committedTitle(items: readonly CardItem[]): string {
  return byVerb(items)
    .map(([verb]) => {
      const objects = tally(items.filter((item) => item.verb === verb), (item) => item.object,
        (item) => (item.object === "设置" ? item.fields.length || 1 : 1))
        .map(([object, n]) => `${n} ${UNITS.get(object) ?? "个"}${object}`);
      return `已${verb === "新建" ? "加入" : verb} ${objects.join("、")}`;
    })
    .join("，");
}

/** 主按钮上的字。清单里只要有新建就写「加入」。 */
export function confirmLabel(items: readonly CardItem[], single: boolean): string {
  if (items.length === 0 || items.some((item) => item.verb === "新建")) {
    return single ? "确认新建" : "确认加入";
  }
  const verb = items[0].verb;
  return `确认${items.every((item) => item.verb === verb) ? verb : "修改"}`;
}

export function pickedItems({ draft, excluded }: DraftState): CardItem[] {
  if (draft.kind !== "items") return [];
  return draft.items.filter(
    ({ item_id }) => !excluded.includes(item_id) && !draft.settled_item_ids.includes(item_id),
  );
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
