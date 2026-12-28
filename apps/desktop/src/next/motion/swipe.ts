import { clamp, mix, progress, rubberBand, snapTarget } from "./physics";
import { SWIPE } from "./tokens";

const FULL_SAMPLE = 210;
const RIGHT_LIMIT = 18;
type Thresholds = { reveal: number; full: number };

// 正方向为左滑，速度单位为 px/s。只有实际越线才会请求删除。
export function swipeSettle(offset: number, velocity: number, { reveal, full }: Thresholds = SWIPE) {
  if (offset >= full) return "delete";
  if (offset <= 0) return "closed";
  return snapTarget(offset, velocity, [0, reveal]) ? "open" : "closed";
}

export function swipeOffset(offset: number, width: number) {
  if (offset < 0) return rubberBand(offset, RIGHT_LIMIT, 0.25);
  const limit = Math.max(0, width - SWIPE.buttonSize);
  if (offset <= limit) return offset;
  return limit + rubberBand(offset - limit, Math.min(SWIPE.buttonSize / 2, limit));
}

export function maskStops(offset: number, width: number, { reveal }: Thresholds = SWIPE) {
  const x = clamp(offset, 0, Math.max(0, width));
  if (!x) return null;
  const single = reveal === SWIPE.single.reveal;
  const show = progress(x, 0, reveal);
  const more = progress(x, reveal, FULL_SAMPLE);
  return {
    first: show * mix(single ? 16 : 7, 23, more),
    second: show * mix(single ? 36 : 17, 55, more),
    end: show * mix(single ? 52 : 24, 78, more),
    firstAlpha: mix(single ? 0.18 : 0.42, 0.18, more),
    secondAlpha: mix(single ? 0.66 : 0.84, 0.66, more),
    blur: single ? 40 : show * mix(24, 40, more),
  };
}

function deleteWidth(x: number, { reveal, full }: Thresholds) {
  const { buttonSize, inset } = SWIPE;
  if (x <= reveal) return buttonSize;
  if (x >= full || reveal === SWIPE.single.reveal) return x - 2 * inset;
  // 三次 Hermite 插值，起点斜率为 0，终点斜率为 1，接上 x - 2 * inset。
  const t = progress(x, reveal, full);
  const growth = full - 2 * inset - buttonSize;
  return buttonSize + t * t * (growth * (3 - 2 * t) - (full - reveal) * (1 - t));
}

export function buttonMetrics(offset: number, width: number, thresholds: Thresholds = SWIPE) {
  const x = clamp(offset, 0, Math.max(0, width));
  const opacity = progress(x, 0, thresholds.reveal);
  const scale = mix(0.6, 1, opacity);
  const size = deleteWidth(x, thresholds);
  // 删除钮左端圆心移到编辑钮中心时，编辑钮已完全消失。
  const covered = progress(size - SWIPE.buttonSize, 0, SWIPE.buttonSize + SWIPE.inset);
  return {
    width: size, scale, opacity,
    editOpacity: opacity * (1 - covered),
    editScale: scale * mix(1, 0.88, covered),
    full: x >= thresholds.full,
  };
}
