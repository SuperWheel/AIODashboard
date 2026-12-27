import { addDays, monthOf, weekdayIndex } from "../model/day";
import type { StatsPeriod, StatsScope } from "./types";

/** 每周第一天：0 是周一，6 是周日，和 weekdayIndex 同一套编号。 */
export type WeekStart = 0 | 6;

export const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

/** 画板里除了「最近一……」之外各给几段 */
const WEEKS = 4;
const MONTHS = 5;
const YEARS = 4;

export function shiftMonth(month: string, n: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  const year = String(Math.floor(index / 12)).padStart(4, "0");
  return `${year}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function monthEnd(month: string): string {
  return addDays(`${shiftMonth(month, 1)}-01`, -1);
}

export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

/** 从每周第一天算起，这一天排在第几列。 */
export function weekColumn(day: string, weekStart: WeekStart): number {
  return (weekdayIndex(day) - weekStart + 7) % 7;
}

export function weekdayOrder(weekStart: WeekStart): number[] {
  return Array.from({ length: 7 }, (_, i) => (i + weekStart) % 7);
}

/** 12/24 */
export function slashDay(day: string): string {
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
}

function weekLabel(from: string, to: string): string {
  const sameMonth = monthOf(from) === monthOf(to);
  return `${slashDay(from)}–${sameMonth ? Number(to.slice(8, 10)) : slashDay(to)}`;
}

function weeks(today: string, weekStart: WeekStart): StatsPeriod[] {
  const first = addDays(today, -weekColumn(today, weekStart));
  const list = Array.from({ length: WEEKS }, (_, i) => {
    const from = addDays(first, -7 * i);
    const to = addDays(from, 6);
    const label = i === 0 ? "本周" : i === 1 ? "上周" : weekLabel(from, to);
    return { key: from, label, scope: "week" as const, from, to };
  });
  return [
    { key: "rolling", label: "最近一周", scope: "week", from: addDays(today, -6), to: today },
    ...list,
  ];
}

function months(today: string): StatsPeriod[] {
  const current = monthOf(today);
  const list = Array.from({ length: MONTHS }, (_, i) => {
    const month = shiftMonth(current, -i);
    const name = `${Number(month.slice(5, 7))}月`;
    const sameYear = month.slice(0, 4) === current.slice(0, 4);
    const label =
      i === 0 ? "本月" : i === 1 ? "上月" : sameYear ? name : `${month.slice(0, 4)}年${name}`;
    return { key: month, label, scope: "month" as const, from: `${month}-01`, to: monthEnd(month) };
  });
  return [
    { key: "rolling", label: "最近一月", scope: "month", from: addDays(today, -29), to: today },
    ...list,
  ];
}

function years(today: string): StatsPeriod[] {
  const current = Number(today.slice(0, 4));
  const list = Array.from({ length: YEARS }, (_, i) => {
    const year = String(current - i).padStart(4, "0");
    const label = i === 0 ? "今年" : i === 1 ? "去年" : `${year}年`;
    return { key: year, label, scope: "year" as const, from: `${year}-01-01`, to: `${year}-12-31` };
  });
  // 按整月算，不然头尾会出现两个不完整的同名月份
  const from = `${shiftMonth(monthOf(today), -11)}-01`;
  return [{ key: "rolling", label: "最近一年", scope: "year", from, to: today }, ...list];
}

/** 时间段那一行，第一项是滚动窗口，第二项是当前这一段（默认选中）。 */
export function periodsOf(
  scope: StatsScope,
  today: string,
  weekStart: WeekStart = 0,
): StatsPeriod[] {
  if (scope === "week") return weeks(today, weekStart);
  return scope === "month" ? months(today) : years(today);
}

export function isCurrentPeriod(period: StatsPeriod, today: string): boolean {
  return period.key !== "rolling" && period.from <= today && today <= period.to;
}
