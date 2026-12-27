import type { Detent } from "./types";

export type Axis = "x" | "y";

export interface PanSample {
  t: number;
  x: number;
  y: number;
}

export const LOCK_DISTANCE = 8;
/** 超过这个速度（px/ms）算甩动 */
const FLICK = 0.4;
/** 甩动时按这么久的惯性推算落点 */
const GLIDE_MS = 180;
const VELOCITY_WINDOW_MS = 100;

/** 移动够远才定方向，定了就不再变；还没定返回 null。 */
export function lockAxis(dx: number, dy: number): Axis | null {
  if (Math.hypot(dx, dy) < LOCK_DISTANCE) return null;
  return Math.abs(dx) > Math.abs(dy) ? "x" : "y";
}

/** 松手前 100ms 的平均速度，px/ms。停住再松手时窗口里只剩终点，速度为 0。 */
export function velocityOf(samples: PanSample[], now: number): { x: number; y: number } {
  const recent = samples.filter((s) => now - s.t <= VELOCITY_WINDOW_MS);
  const first = recent[0];
  const last = recent[recent.length - 1];
  if (!first || last.t === first.t) return { x: 0, y: 0 };
  const dt = last.t - first.t;
  return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
}

/** 拖过两端之后只跟三成，松手会弹回来。 */
export function rubberBand(value: number, min: number, max: number): number {
  if (value < min) return min - (min - value) * 0.3;
  if (value > max) return max + (value - max) * 0.3;
  return value;
}

/**
 * 松手后停在哪一档。慢拖按位置就近；甩动一定朝甩的方向走至少一档，
 * 甩得够远可以越过中间那档。heights 从小到大。
 */
export function snapDetent(
  height: number,
  velocity: number,
  heights: readonly [number, number, number],
): Detent {
  const all: Detent[] = [0, 1, 2];
  let candidates = all;
  let target = height;
  if (Math.abs(velocity) >= FLICK) {
    target = height + velocity * GLIDE_MS;
    const ahead = all.filter((d) => (velocity > 0 ? heights[d] > height : heights[d] < height));
    if (ahead.length) candidates = ahead;
  }
  return candidates.reduce((best, d) =>
    Math.abs(heights[d] - target) < Math.abs(heights[best] - target) ? d : best,
  );
}

/** 左右滑松手：-1 上一页，1 下一页，0 弹回。往回甩不算翻页。 */
export function snapPage(dx: number, velocity: number, width: number): -1 | 0 | 1 {
  if (dx === 0) return 0;
  const flicked = Math.abs(velocity) >= FLICK;
  if (flicked && Math.sign(velocity) !== Math.sign(dx)) return 0;
  if (!flicked && Math.abs(dx) < width / 3) return 0;
  return dx < 0 ? 1 : -1;
}

/** 当天清单里的一行左滑松手后，删除钮露不露出来。offset 是已经让出的宽度。 */
export function snapReveal(offset: number, velocity: number, full: number): boolean {
  if (Math.abs(velocity) >= FLICK) return velocity < 0;
  return offset > full / 2;
}
