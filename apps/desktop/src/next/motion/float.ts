import { lerp, springKeyframes } from "./physics";
import { DURATION, SPRING } from "./tokens";

const ENTER_SCALE = 0.86;
const ENTER_MS = 500;
const PULSE_SCALE = 1.035;

export function floatDistance(top: number, viewportBottom: number) {
  return Math.max(0, viewportBottom - top);
}

// 只取第一次回到平衡点之前的波形，避免尾部再次下沉。
const rise = springKeyframes({ ...SPRING.snappy, damping: SPRING.gentle.damping }, 1, 0).values;
const settle = rise.findIndex((v, i) => i > 0 && v >= 0 && rise[i - 1] < 0);
const travel = [...rise.slice(0, settle), 0];

export function floatEntry(y: number, scale = ENTER_SCALE) {
  const frames = travel.map((remaining, i) => ({
    offset: i / (travel.length - 1),
    y: y * remaining,
    scale: lerp(1, scale, remaining),
  }));
  return { frames, duration: ENTER_MS };
}

export function countDirection(previous: number, next: number) {
  return Math.sign(next - previous);
}

const release = springKeyframes(SPRING.press, PULSE_SCALE, 1);
export const countPulse = {
  duration: DURATION.press + release.duration,
  scales: [1, ...release.values],
  peak: DURATION.press / (DURATION.press + release.duration),
};

export function widthScale(previous: number, next: number, current: number) {
  return next > 0 ? previous * current / next : 1;
}
