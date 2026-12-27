/** 月历卡片的尺寸，数值取自 GlassCalendar / GlassCalendarFull / GlassCalendarWeek。 */
export const ROW = 46;
export const ROW_GAP = 2;
/** 上边框 1 + 内边距 8 + 星期行 22 */
const CARD_TOP = 31;
const FOOT = 24;
const FOOT_FULL = 17;
/** 内边距 8 + 下边框 1 */
const CARD_BOTTOM = 9;

export type WorkLevel = 0 | 1 | 2 | 3 | 4;

/**
 * 格子底色的档位：当天有几条，做完没做完都算，4 条以上同一档。
 * 总览热力图数的是完成了几件，分档不同，不要混用。
 */
export function workLevel(total: number): WorkLevel {
  return Math.max(0, Math.min(4, total)) as WorkLevel;
}

export type CardHeights = readonly [number, number, number];

/** space：从卡片顶边到底栏上沿的高度，整月展开铺满它。 */
export function cardHeights(rows: number, space: number): CardHeights {
  const chrome = CARD_TOP + FOOT + CARD_BOTTOM;
  const month = chrome + rows * ROW + (rows - 1) * ROW_GAP;
  return [chrome + ROW, month, Math.max(space, month + 1)];
}

/** 卡片高度换算成进度：0 单周，1 整月，2 整月展开。拖过头时停在两端。 */
export function progressOf(height: number, [week, month, full]: CardHeights): number {
  if (height <= week) return 0;
  if (height < month) return (height - week) / (month - week);
  return Math.min(2, 1 + (height - month) / (full - month));
}

/** 给定卡片高度时，日期格那块区域的几何。focusRow 是单周视图留下的那一行。 */
export function gridGeometry(height: number, progress: number, rows: number, focusRow: number) {
  const q = Math.max(0, progress - 1);
  const foot = FOOT + (FOOT_FULL - FOOT) * q;
  const view = Math.max(ROW, height - CARD_TOP - foot - CARD_BOTTOM);
  const row = q > 0 ? Math.max(ROW, (view - (rows - 1) * ROW_GAP) / rows) : ROW;
  const shift = progress < 1 ? -(1 - progress) * focusRow * (ROW + ROW_GAP) : 0;
  return { view, row, shift, foot };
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

/** 10px 粗体下的估算宽度：汉字一个字宽，其余约六成。 */
export function overflowsLine(label: string, width: number): boolean {
  let total = 0;
  for (const char of label) total += /[\u2e80-\uffef]/.test(char) ? 10 : 6;
  return total > width;
}

export const POPOVER = { width: 230, height: 300, veil: 62 };
const POPOVER_MARGIN = 26;

/** 当天小卡片的位置：以被点的格子为中心，再收进月历和底栏之间。origin 用来从那一格展开。 */
export function popoverBox(
  cell: { x: number; y: number },
  bounds: { width: number; top: number; bottom: number },
) {
  const { width, height, veil } = POPOVER;
  const within = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  const left = within(cell.x - width / 2, POPOVER_MARGIN, bounds.width - width - POPOVER_MARGIN);
  const top = within(cell.y - height / 2, bounds.top, Math.max(bounds.top, bounds.bottom - veil - height));
  return { left, top, origin: `${cell.x - left}px ${cell.y - top}px` };
}
