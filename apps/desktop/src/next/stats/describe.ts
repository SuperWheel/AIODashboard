import { addDays, monthOf, weekdayIndex } from "../model/day";
import {
  WEEKDAYS,
  isCurrentPeriod,
  shiftMonth,
  slashDay,
} from "./periods";
import type { DayStat, MonthStat, PendingItem, StatsPeriod } from "./types";

export function weekdayName(day: string): string {
  return `周${WEEKDAYS[weekdayIndex(day)]}`;
}

/** 本地时间 07:20 */
export function clockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function percent(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

/** 小窗里条目后面的日期：周里写星期，月和年里写日期。 */
export function recentDay(day: string, today: string, scope: StatsPeriod["scope"]): string {
  if (day === today) return "今天";
  return scope === "week" ? weekdayName(day) : slashDay(day);
}

export function pendingLabel(item: PendingItem, today: string): string {
  if (item.late_days > 0) return `顺延 ${item.late_days} 天`;
  if (!item.day) return "没有日期";
  const name =
    item.day === today
      ? "今天"
      : item.day === addDays(today, 1)
        ? "明天"
        : slashDay(item.day);
  return item.time ? `${name} ${item.time}` : name;
}

/** 折线上的一个点；value 为 null 表示还没到。 */
export interface LinePoint {
  key: string;
  value: number | null;
  /** 横轴上写的字，null 表示这一格不写 */
  tick: string | null;
  current: boolean;
  title: string;
  valueText: string;
  detail: string;
}

function splitText(done: number, onTime: number): string {
  return done > 0 ? `按时 ${onTime} 件 · 顺延 ${done - onTime} 件` : "";
}

function dayPoint(stat: DayStat | undefined, day: string, today: string) {
  return {
    key: day,
    value: stat ? stat.done_count : null,
    current: day === today,
    title: `${weekdayName(day)} · ${slashDay(day)}`,
    valueText: `${stat?.done_count ?? 0} 件`,
    detail: stat ? splitText(stat.done_count, stat.on_time_count) : "",
  };
}

/** 月的横轴每五天写一个；今天一定写，离它太近的那个让位。 */
function monthTick(index: number, day: string, todayIndex: number, rolling: boolean) {
  const label = rolling ? slashDay(day) : String(Number(day.slice(8, 10)));
  if (index === todayIndex) return label;
  if (rolling) return (todayIndex - index) % 5 === 0 ? label : null;
  const near = todayIndex >= 0 && Math.abs(index - todayIndex) <= 2;
  return index % 5 === 0 && !near ? label : null;
}

export function dailyPoints(period: StatsPeriod, days: DayStat[], today: string): LinePoint[] {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const points: LinePoint[] = [];
  const todayIndex = dayDistance(period.from, today, period.to);
  for (let day = period.from, i = 0; day <= period.to; day = addDays(day, 1), i++) {
    const tick =
      period.scope === "week"
        ? day === today
          ? "今天"
          : WEEKDAYS[weekdayIndex(day)]
        : monthTick(i, day, todayIndex, period.key === "rolling");
    points.push({ ...dayPoint(byDay.get(day), day, today), tick });
  }
  return points;
}

/** today 是这段时间里的第几天，不在里面时为 -1 */
function dayDistance(from: string, today: string, to: string): number {
  if (today < from || today > to) return -1;
  return Math.round((Date.parse(today) - Date.parse(from)) / 86_400_000);
}

function monthPoints(
  period: StatsPeriod,
  months: MonthStat[],
  today: string,
  build: (stat: MonthStat) => Pick<LinePoint, "value" | "valueText" | "detail">,
): LinePoint[] {
  const byMonth = new Map(months.map((m) => [m.month, m]));
  return Array.from({ length: 12 }, (_, i) => {
    const month = shiftMonth(monthOf(period.from), i);
    const stat = byMonth.get(month);
    const number = String(Number(month.slice(5, 7)));
    return {
      key: month,
      tick: number,
      current: month === monthOf(today),
      title: `${number}月`,
      ...(stat ? build(stat) : { value: null, valueText: "", detail: "" }),
    };
  });
}

export function monthlyPoints(period: StatsPeriod, months: MonthStat[], today: string) {
  return monthPoints(period, months, today, (m) => ({
    value: m.done_count,
    valueText: `${m.done_count} 件`,
    detail: splitText(m.done_count, m.on_time_count),
  }));
}

/** 没有完成过事情的月份没有按时率，曲线从旁边的月份直接连过去。 */
export function onTimePoints(period: StatsPeriod, months: MonthStat[], today: string) {
  return monthPoints(period, months, today, (m) => ({
    value: m.done_count > 0 ? percent(m.on_time_count, m.done_count) : null,
    valueText: `${percent(m.on_time_count, m.done_count)}%`,
    detail: splitText(m.done_count, m.on_time_count),
  }));
}

/** 「比 1 月高 14 个点」：最后一个月和第一个月比。 */
export function onTimeTrend(points: LinePoint[]): string {
  const known = points.filter((p) => p.value !== null);
  if (known.length < 2) return "";
  const first = known[0];
  const change = known[known.length - 1].value! - first.value!;
  if (change === 0) return `和 ${first.tick} 月一样`;
  return `比 ${first.tick} 月${change > 0 ? "高" : "低"} ${Math.abs(change)} 个点`;
}

/** 「日均 4.0 件」；还没到的日子不算。 */
export function dailyAverage(days: DayStat[]): number {
  return days.length ? days.reduce((sum, d) => sum + d.done_count, 0) / days.length : 0;
}

export function wordCloudTitle(period: StatsPeriod, today: string): string {
  if (!isCurrentPeriod(period, today)) return `${period.label}都在忙什么`;
  return period.scope === "month" ? "这个月都在忙什么" : "这一年都在忙什么";
}

export function yearHeatTitle(period: StatsPeriod, today: string): string {
  return isCurrentPeriod(period, today) ? "全年热力图" : `${period.label}热力图`;
}

export function topIndex(values: number[]): number {
  const max = Math.max(...values);
  return max > 0 ? values.indexOf(max) : -1;
}

export function yearRecords(days: DayStat[], months: MonthStat[], longestStreak: number) {
  const day = days[topIndex(days.map((d) => d.done_count))];
  const month = months[topIndex(months.map((m) => m.done_count))];
  return [
    day && {
      label: "完成最多的一天",
      value: `${Number(day.day.slice(5, 7))}月${Number(day.day.slice(8, 10))}日 · ${day.done_count} 件`,
    },
    month && {
      label: "完成最多的一个月",
      value: `${Number(month.month.slice(5, 7))}月 · ${month.done_count} 件`,
    },
    longestStreak > 0 && { label: "最长连续", value: `${longestStreak} 天` },
  ].filter((r): r is { label: string; value: string } => Boolean(r));
}
