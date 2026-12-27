import { addDays, weekdayIndex } from "../model/day";

const pad = (n: number) => String(n).padStart(2, "0");

export function makeDay(year: number, month: number, date: number): string {
  return `${String(year).padStart(4, "0")}-${pad(month)}-${pad(date)}`;
}

export function dayParts(day: string): { year: number; month: number; date: number } {
  const [year, month, date] = day.split("-").map(Number);
  return { year, month, date };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 日子超出当月时取当月最后一天，例如 2 月 31 日 → 2 月 28 日。 */
export function clampedDay(year: number, month: number, date: number): string {
  return makeDay(year, month, Math.min(date, daysInMonth(year, month)));
}

/** b − a，单位是天。 */
export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function shiftMonth(month: string, n: number): string {
  const [year, m] = month.split("-").map(Number);
  const total = year * 12 + (m - 1) + n;
  return `${String(Math.floor(total / 12)).padStart(4, "0")}-${pad((total % 12) + 1)}`;
}

/** 周一开头的月历格子，月初之前的空格是 null；末尾不补。 */
export function monthCells(month: string): (string | null)[] {
  const [year, m] = month.split("-").map(Number);
  const first = makeDay(year, m, 1);
  return [
    ...Array<null>(weekdayIndex(first)).fill(null),
    ...Array.from({ length: daysInMonth(year, m) }, (_, i) => addDays(first, i)),
  ];
}

export function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function timeOf(minutes: number): string {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** 往后或往前推若干分钟，跨过零点时日期跟着变。 */
export function addMinutes(day: string, time: string, delta: number): { day: string; time: string } {
  const total = minutesOf(time) + delta;
  const days = Math.floor(total / 1440);
  return { day: addDays(day, days), time: timeOf(total - days * 1440) };
}

/** 下一个整点；23 点之后仍取 23:00，不跳到第二天。 */
export function nextHour(time: string): string {
  return timeOf(Math.min(Math.floor(minutesOf(time) / 60) + 1, 23) * 60);
}
