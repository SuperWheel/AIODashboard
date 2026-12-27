import type { DayView, SpecialDay } from "./types";

const DAY_MS = 86_400_000;

// 逻辑日没有时区，借用 UTC 日历可避开夏令时切换。
const stamp = (day: string) => Date.parse(`${day}T00:00:00Z`);

export function daysBetween(from: string, to: string): number {
  return Math.round((stamp(to) - stamp(from)) / DAY_MS);
}

const yearOf = (day: string) => Number(day.slice(0, 4));

/** 同月同日换到另一年。2 月 29 日在平年落到 2 月 28 日。 */
export function dateInYear(date: string, year: number): string {
  const head = String(year).padStart(4, "0");
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return date.endsWith("-02-29") && !leap ? `${head}-02-28` : head + date.slice(4);
}

/** 下一次是哪天（含今天）。不重复的就是它自己，可能已经过去。 */
export function nextOccurrence(day: Pick<SpecialDay, "date" | "repeat">, today: string): string {
  if (day.repeat === "none" || day.date >= today) return day.date;
  const thisYear = dateInYear(day.date, yearOf(today));
  return thisYear >= today ? thisYear : dateInYear(day.date, yearOf(today) + 1);
}

function viewOn(day: SpecialDay, on: string, today: string): DayView {
  const daysLeft = daysBetween(today, on);
  return {
    day,
    on,
    today,
    daysLeft,
    phase: daysLeft === 0 ? "today" : daysLeft > 0 ? "upcoming" : "past",
    years: day.kind === "countdown" ? null : yearOf(on) - yearOf(day.date),
  };
}

export function viewDay(day: SpecialDay, today: string): DayView {
  return viewOn(day, nextOccurrence(day, today), today);
}

/** 日历某一天上的特殊日。每年重复的从开始那年算起，之前的年份没有。 */
export function daysOn(days: SpecialDay[], date: string, today: string): DayView[] {
  return days
    .filter((d) =>
      d.repeat === "yearly"
        ? date >= d.date && dateInYear(d.date, yearOf(date)) === date
        : d.date === date,
    )
    .map((d) => viewOn(d, date, today));
}

/** 离今天近的在前；已经过了的排在最后，刚过的在前。 */
export function byNearness(a: DayView, b: DayView): number {
  const past = (v: DayView) => (v.phase === "past" ? 1 : 0);
  return past(a) - past(b) || Math.abs(a.daysLeft) - Math.abs(b.daysLeft);
}
