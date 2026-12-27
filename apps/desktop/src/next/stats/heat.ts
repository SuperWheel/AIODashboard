import { weekdayIndex } from "../model/day";
import type { HeatLevel } from "../model/types";
import { daysBetween, monthEnd, shiftMonth, weekColumn, type WeekStart } from "./periods";
import type { BandStat, DayBand, DayStat } from "./types";

export const BANDS: { key: DayBand; label: string; hint: string }[] = [
  { key: "morning", label: "早上", hint: "9 点前" },
  { key: "forenoon", label: "上午", hint: "9–12 点" },
  { key: "afternoon", label: "下午", hint: "12–18 点" },
  { key: "evening", label: "晚上", hint: "18 点后" },
];

/** 按最大值分四档。周的格子件数很少，用固定的档会全挤在最浅的一档。 */
export function relativeLevel(count: number, max: number): HeatLevel {
  if (count <= 0 || max <= 0) return 0;
  return Math.min(4, Math.ceil((count / max) * 4)) as HeatLevel;
}

/** 件数最多的时段；都没有时为 null，一样多时取靠前的。 */
export function busiestBand(bands: BandStat[]): { label: string; count: number } | null {
  let best: { label: string; count: number } | null = null;
  for (const { key, label } of BANDS) {
    const count = bands.reduce((sum, b) => sum + (b.band === key ? b.items.length : 0), 0);
    if (count > (best?.count ?? 0)) best = { label, count };
  }
  return best;
}

/** 日历格子：前面补空位，让第一天落在对应的星期下面。 */
export function calendarCells(from: string, to: string, weekStart: WeekStart): (string | null)[] {
  return [...Array<null>(weekColumn(from, weekStart)).fill(null), ...daysBetween(from, to)];
}

/** 一年拆成十二个小月历 */
export function monthBlocks(from: string, weekStart: WeekStart) {
  return Array.from({ length: 12 }, (_, i) => {
    const month = shiftMonth(from.slice(0, 7), i);
    return { month, cells: calendarCells(`${month}-01`, monthEnd(month), weekStart) };
  });
}

/**
 * 小月历的格子只有八九像素，手指点不准，所以按坐标找离得最近的一天，
 * 而不是要求点中格子本身。
 */
export function nearestCell(
  cells: (string | null)[],
  x: number,
  y: number,
  width: number,
  gap: number,
): number {
  const size = (width - gap * 6) / 7;
  let best = -1;
  let bestDistance = Infinity;
  cells.forEach((cell, i) => {
    if (!cell) return;
    const cx = (i % 7) * (size + gap) + size / 2;
    const cy = Math.floor(i / 7) * (size + gap) + size / 2;
    const distance = Math.hypot(cx - x, cy - y);
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  });
  return best;
}

/** 平均每个星期几完成多少件，下标 0 是周一。 */
export function weekdayAverages(days: DayStat[]): number[] {
  const sums = Array<number>(7).fill(0);
  const counts = Array<number>(7).fill(0);
  for (const { day, done_count } of days) {
    const i = weekdayIndex(day);
    sums[i] += done_count;
    counts[i]++;
  }
  return sums.map((sum, i) => (counts[i] ? sum / counts[i] : 0));
}
