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

export function buildHeatmap(
  counts: { day: string; done_count: number }[],
  today: string,
  weeks = HEATMAP_WEEKS,
  weekStart: WeekStart = 0,
): HeatmapModel {
  const { from } = heatmapRange(today, weeks, weekStart);
  const byDay = new Map(counts.map(({ day, done_count }) => [day, done_count]));
  const cells: HeatCell[] = [];
  let total = 0;
  let streak = 0;
  for (let i = 0; i < weeks * 7; i++) {
    const day = addDays(from, i);
    const isToday = day === today;
    const isFuture = day > today;
    const count = isFuture ? 0 : (byDay.get(day) ?? 0);
    cells.push({ day, count, level: heatLevel(count), isToday, isFuture });
    total += count;
    // 今天尚未结束，只有过去的空白日才会中断连续记录。
    if (count > 0) streak++;
    else if (!isToday && !isFuture) streak = 0;
  }
  return { cells, total, streak };
}
