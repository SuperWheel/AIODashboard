/** 左滑删除的手势判定。inset 是卡片右边让出的宽度（像素），0 = 合上。 */

/** 露出圆形删除钮 */
export const REVEAL = 64;
/** 拉到这里显示「松手删除」 */
export const ARMED = 150;
/** 再往左就拉不动了 */
export const FULL = 210;

const SLOP = 8;
/** 与 useLongPress 的计时一致：按住不动这么久就归长按，不再当成滑动 */
const LONG_PRESS_MS = 450;
const FLING = 0.35;

export type Axis = "pending" | "swipe" | "none";

/** 手指移动后判断这次归谁：横着走是左滑，竖着走留给页面滚动。 */
export function decideAxis(dx: number, dy: number, elapsedMs: number, open: boolean): Axis {
  if (elapsedMs >= LONG_PRESS_MS) return "none";
  if (Math.hypot(dx, dy) < SLOP) return "pending";
  if (Math.abs(dx) <= Math.abs(dy) * 1.2) return "none";
  // 合着的时候往右滑没有意义
  return dx < 0 || open ? "swipe" : "none";
}

/** 手指拉到的位置 → 实际让出的宽度，拉过头之后越来越沉。 */
export function dragInset(raw: number): number {
  if (raw <= 0) return 0;
  return raw <= FULL ? raw : FULL + Math.min(24, (raw - FULL) * 0.2);
}

/** 松手之后去哪。velocity 是往左的速度，像素每毫秒。 */
export function settle(inset: number, velocity: number): "closed" | "open" | "confirm" {
  if (inset >= ARMED) return "confirm";
  if (velocity > FLING) return "open";
  if (velocity < -FLING) return "closed";
  return inset >= REVEAL / 2 ? "open" : "closed";
}

export interface SwipeLook {
  button: { width: number; height: number; opacity: number };
  armed: boolean;
  /** 文字从左到右由虚到实的三个断点，百分比 */
  fade: [number, number, number];
  /** 0–1，左侧那层模糊的浓度 */
  blur: number;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** 画板给了 64 和 210 两个位置的样子，中间按比例过渡。 */
export function swipeLook(inset: number): SwipeLook {
  const shown = Math.min(1, inset / REVEAL);
  const pulled = Math.min(1, Math.max(0, (inset - REVEAL) / (FULL - REVEAL)));
  const size = Math.max(0, Math.min(48, inset - 16));
  // 拉过头时按钮跟着变长，不和卡片拉开空隙
  const stretched = mix(48, 196, pulled) + Math.max(0, inset - FULL);
  return {
    button: { width: pulled > 0 ? stretched : size, height: size, opacity: shown },
    armed: inset >= ARMED,
    fade: [
      mix(16 * shown, 23, pulled),
      mix(36 * shown, 55, pulled),
      mix(52 * shown, 78, pulled),
    ],
    blur: shown,
  };
}
