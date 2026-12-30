import { progress } from "../motion/physics";

// 单周同样保留末行的 2px 行距，图例向上补回这 2px。
export const ROW_HEIGHT = 46 + 2;
export const FOOTER_HEIGHT = 24 - 2;
/**
 * 格子外面还能画多远：今天的描边比列宽还宽，选中格也有投影。
 * 9 正好到卡片外沿（内边距 8 加边框 1），再大就画到卡片外面了。
 */
export const CLIP_BLEED = 9;
const CARD_TOP = 31;
const CARD_BOTTOM = 9;
const FOOT_FULL = 17;
// 伸到底栏下方的距离等于卡片圆角半径，网格和把手仍停在底栏上方。
export const CARD_RADIUS = 28;
const FULL_SETTLED = 1.98;

export function isFullSettled(p: number) {
  return p >= FULL_SETTLED;
}

export function fullGrid(rows: number, space: number) {
  const month = CARD_TOP + rows * ROW_HEIGHT + FOOTER_HEIGHT + CARD_BOTTOM;
  const visible = Math.max(space, month + 1);
  const fullHeight = visible + CARD_RADIUS;
  const height = visible - CARD_TOP - FOOT_FULL - CARD_BOTTOM;
  return { fullHeight, height, row: (height - (rows - 1) * 2) / rows };
}

// 网格里始终保留行间的 2px，末行下面的 2px 随展开收掉。
export function gridRange(rows: number, space: number) {
  const full = fullGrid(rows, space);
  const month = rows * ROW_HEIGHT;
  return { month, growth: full.height - month, fullRow: full.row };
}

/** 同一组变量驱动整页，回弹越过端点时格子保持静止。长度统一用 px。 */
export function monthMorph(p: number) {
  const t = progress(p, 1, 2);
  return {
    "--cal-t": t,
    "--cal-tail": 2 * (1 - t),
    "--cal-badge-top": 4 * (1 - t),
    "--cal-badge-width": 38 - 4 * t,
    "--cal-badge-height": 38 - 12 * t,
    "--cal-radius": 12 - 3 * t,
    "--cal-ring": 4 * (1 - t),
    "--cal-zoom": 1 + t / 15,
    "--cal-dots": 1 - progress(t, 0, 0.25),
    "--cal-heat": 1 - 0.4 * progress(t, 0, 0.45),
    "--cal-heat-opacity": 1 - progress(t, 0.15, 0.45),
    "--cal-legend": 1 - progress(t, 0, 0.25),
    "--cal-foot-shift": (FOOTER_HEIGHT - FOOT_FULL) * t,
    "--cal-extension": CARD_RADIUS * t,
  };
}

// 数字和圆点在 38px 内一起居中，间距 4px，特殊日点径 5px，待办和系统日程点径 4px。
export function numberLift(small: boolean, special: boolean) {
  return special ? 4.5 : small ? 4 : 0;
}

/** 图例右半边写得下「系统日程」这一项的最小卡片宽度：再窄就会压到中间的手柄。 */
const LEGEND_MIN_WIDTH = 428;

/** days 是正显示的那几天。范围里有系统日程、又放得下才列进图例。 */
export function legendHasSystem(days: readonly string[], events: ReadonlyMap<string, readonly unknown[]>, width: number) {
  return width >= LEGEND_MIN_WIDTH && days.some((day) => events.has(day));
}

export type WorkLevel = 0 | 1 | 2 | 3 | 4;

/**
 * 格子底色的档位：当天有几条，做完没做完都算，4 条以上同一档。
 * 总览热力图数的是完成了几件，分档不同，不要混用。
 */
export function workLevel(total: number): WorkLevel {
  return Math.max(0, Math.min(4, total)) as WorkLevel;
}

const NUMBER_BLOCK = 28;
const LINE = 17 + 2;

/** 整月展开的一格里写几条、剩几条写成「+N」。最多三条；行高不够时让位给「+N」。 */
export function visibleLines(count: number, rowHeight: number): { shown: number; more: number } {
  const slots = Math.max(1, Math.floor((rowHeight - NUMBER_BLOCK) / LINE));
  if (count <= Math.min(3, slots)) return { shown: count, more: 0 };
  const shown = Math.min(3, Math.max(0, slots - 1));
  return { shown, more: count - shown };
}

/** 特殊日、系统日程前面的图标和它右边的间距 */
export const LINE_ICON = { size: 10, gap: 2 };
/** 条目左右各留的内边距，同 .cal-line */
const LINE_PADDING = 2;

/**
 * 前面带图标时文字能用的宽度。三个字比图标右边剩下的宽不到 1px，
 * 画板里让它压进右内边距、不渐隐，所以把那 2px 也算上。
 */
export function iconLineWidth(lineWidth: number): number {
  return lineWidth - LINE_ICON.size - LINE_ICON.gap + LINE_PADDING;
}

/** 10px 粗体下的估算宽度：汉字一个字宽，其余约六成。 */
export function overflowsLine(label: string, width: number): boolean {
  let total = 0;
  for (const char of label) total += /[\u2e80-\uffef]/.test(char) ? 10 : 6;
  return total > width;
}

export const POPOVER = { width: 230, height: 300, veil: 62 };
const POPOVER_MARGIN = 26;

/** 当天小卡片的位置：以被点的格子为中心，再收进月历和底栏之间。 */
export function popoverBox(
  cell: { x: number; y: number },
  bounds: { width: number; top: number; bottom: number },
) {
  const { width, height, veil } = POPOVER;
  const within = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  const left = within(cell.x - width / 2, POPOVER_MARGIN, bounds.width - width - POPOVER_MARGIN);
  const top = within(cell.y - height / 2, bounds.top, Math.max(bounds.top, bounds.bottom - veil - height));
  return { left, top };
}
