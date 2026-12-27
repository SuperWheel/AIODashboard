import { clamp, mix, progress, rubberBand, snapTarget } from "./physics";
import { SWIPE } from "./tokens";

const FULL_SAMPLE = 210;
const RIGHT_LIMIT = 18;

// 正方向为左滑，速度单位为 px/s。只有实际越线才会请求删除。
export function swipeSettle(offset: number, velocity: number): "closed" | "open" | "delete" {
  if (offset >= SWIPE.full) return "delete";
  if (offset <= 0) return "closed";
  return snapTarget(offset, velocity, [0, SWIPE.reveal]) ? "open" : "closed";
}

export function swipeOffset(offset: number, width: number) {
  if (offset < 0) return rubberBand(offset, RIGHT_LIMIT, 0.25);
  const limit = Math.max(0, width - SWIPE.buttonSize);
  if (offset <= limit) return offset;
  return limit + rubberBand(offset - limit, Math.min(SWIPE.buttonSize / 2, limit));
}

export function maskStops(offset: number, width: number): [number, number, number] | null {
  const x = clamp(offset, 0, Math.max(0, width));
  if (!x) return null;
  const first = progress(x, 0, SWIPE.reveal);
  const more = progress(x, SWIPE.reveal, FULL_SAMPLE);
  return [first * mix(16, 23, more), first * mix(36, 55, more), first * mix(52, 78, more)];
}

export function buttonMetrics(offset: number, width: number) {
  const x = clamp(offset, 0, Math.max(0, width));
  const opacity = progress(x, 0, SWIPE.reveal);
  return {
    width: Math.max(SWIPE.buttonSize, x - 2 * SWIPE.inset),
    scale: mix(0.6, 1, opacity), opacity,
    full: x >= SWIPE.full,
  };
}
