/** 总览横排：到最右边之后还要再拉这么远，松手才进入全部特殊日 */
export const PULL_THRESHOLD = 64;
const PULL_MAX_OFFSET = 64;

export interface PullSample {
  x: number;
  y: number;
  scrollLeft: number;
  maxScroll: number;
}

/** 到头那一刻手指在哪；null = 还没到头，或者往回滑了 */
export type PullAnchor = { x: number; y: number } | null;

/** 只有滚到头之后的那段位移才算「继续拉」。 */
export function trackPull(anchor: PullAnchor, s: PullSample): { anchor: PullAnchor; pull: number } {
  if (s.scrollLeft < s.maxScroll - 1) return { anchor: null, pull: 0 };
  const from = anchor ?? { x: s.x, y: s.y };
  const pull = from.x - s.x;
  // 往回拉过起点：以现在的位置重新起算
  if (pull <= 0) return { anchor: { x: s.x, y: s.y }, pull: 0 };
  // 主要是上下滚动页面时不算
  return { anchor: from, pull: pull > Math.abs(s.y - from.y) ? pull : 0 };
}

export const opensAll = (pull: number) => pull >= PULL_THRESHOLD;

/** 越拉越沉的跟手位移 */
export function pullOffset(pull: number): number {
  return PULL_MAX_OFFSET * (1 - Math.exp(-Math.max(0, pull) / 110));
}

/** 按住多久算长按；手指在这之前移动超过 slop 就当作滚动 */
export const LIFT_MS = 400;
export const LIFT_SLOP = 8;

export const movedTooFar = (dx: number, dy: number) => Math.hypot(dx, dy) > LIFT_SLOP;

export interface GridShape {
  width: number;
  columns: number;
  rowHeight: number;
  gap: number;
  count: number;
}

export function slotOrigin(index: number, g: GridShape): { x: number; y: number; width: number } {
  const width = (g.width - g.gap * (g.columns - 1)) / g.columns;
  return {
    width,
    x: (index % g.columns) * (width + g.gap),
    y: Math.floor(index / g.columns) * (g.rowHeight + g.gap),
  };
}

/** 卡片中心落在哪一格；拖出边界时取最近的一格 */
export function slotAt(center: { x: number; y: number }, g: GridShape): number {
  const { width } = slotOrigin(0, g);
  const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));
  const column = clamp(Math.floor(center.x / (width + g.gap)), g.columns - 1);
  const row = clamp(Math.floor(center.y / (g.rowHeight + g.gap)), Math.ceil(g.count / g.columns) - 1);
  return clamp(row * g.columns + column, g.count - 1);
}

const EDGE = 72;
const EDGE_SPEED = 10;

/** 拖到屏幕上下边缘时每帧滚动多少像素，越靠边越快 */
export function edgeScroll(y: number, top: number, bottom: number): number {
  const up = top + EDGE - y;
  const down = y - (bottom - EDGE);
  if (up > 0) return -Math.min(1, up / EDGE) * EDGE_SPEED;
  if (down > 0) return Math.min(1, down / EDGE) * EDGE_SPEED;
  return 0;
}
