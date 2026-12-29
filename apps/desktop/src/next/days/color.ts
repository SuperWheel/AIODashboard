import type { CSSProperties } from "react";
import type { DayView } from "./types";

/** 新建时的六个预设：暖金、玫红、藤紫、湖蓝、青玉、石墨 */
export const DAY_COLORS = ["#C08424", "#C4588F", "#6A4FBE", "#4C97D8", "#087F5B", "#5F6875"] as const;

/** 日程没选过颜色时的湖蓝，与后端读出来的一致（023 ADDED-10） */
export const DEFAULT_EVENT_COLOR = DAY_COLORS[3];

/** 过了的倒数日褪成偏灰的本色 */
const shade = ({ day, phase }: DayView, color = day.color) =>
  phase === "past" ? `color-mix(in srgb, ${color} 40%, #a3a9b5)` : color;

/** 把特殊日自己的颜色交给 days.css 里的 --day。 */
export const tint = (view: DayView): CSSProperties => ({ "--day": shade(view) }) as CSSProperties;

function channels(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

function whiteContrast(rgb: number[]): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

/** 贺卡封面上是白色大字。自选的颜色太浅时压深一点，保证看得清；预设的颜色不受影响。 */
export function coverColor(hex: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return DAY_COLORS[0];
  let rgb = channels(hex);
  while (whiteContrast(rgb) < 3) rgb = rgb.map((v) => Math.floor(v * 0.94));
  return `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

export const coverTint = (view: DayView): CSSProperties =>
  ({ "--day": shade(view, coverColor(view.day.color)) }) as CSSProperties;
