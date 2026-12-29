import { addDays, weekColumn, type WeekStart } from "./day";
import type { HeatCell, HeatLevel, HeatmapModel } from "./types";

export const HEATMAP_WEEKS = 20;

export function heatmapRange(
  today: string,
  weeks = HEATMAP_WEEKS,
  weekStart: WeekStart = 0,
): { from: string; to: string } {
  const from = addDays(today, -weekColumn(today, weekStart) - (weeks - 1) * 7);
  return { from, to: today };
}

export function heatLevel(count: number): HeatLevel {
  if (count >= 7) return 4;
  if (count >= 5) return 3;
  if (count >= 3) return 2;
  if (count >= 1) return 1;
  return 0;
}

/** 连续天数用后端给的：逐日件数里含日程，自己数会把只有日程的日子也算进去。 */
export function buildHeatmap(
  { days, streak_days }: { days: { day: string; done_count: number }[]; streak_days: number },
  today: string,
  weeks = HEATMAP_WEEKS,
  weekStart: WeekStart = 0,
): HeatmapModel {
  const { from } = heatmapRange(today, weeks, weekStart);
  const byDay = new Map(days.map(({ day, done_count }) => [day, done_count]));
  const cells: HeatCell[] = [];
  let total = 0;
  for (let i = 0; i < weeks * 7; i++) {
    const day = addDays(from, i);
    const isToday = day === today;
    const isFuture = day > today;
    const count = isFuture ? 0 : (byDay.get(day) ?? 0);
    cells.push({ day, count, level: heatLevel(count), isToday, isFuture });
    total += count;
  }
  return { cells, total, streak: streak_days };
}
