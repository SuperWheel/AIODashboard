import { clamp, lerp, mix, progress, rubberBand } from "./physics";

export type CalendarView = "week" | "month" | "full";
export type CalendarSizes = {
  weekIndex: number;
  rowHeight: number;
  monthHeight: number;
  chromeHeight: number;
  fullHeight: number;
};

export function stageHeights(sizes: CalendarSizes) {
  const week = sizes.chromeHeight + sizes.rowHeight;
  const month = Math.max(week + 1, sizes.chromeHeight + sizes.monthHeight);
  return [week, month, Math.max(month + 1, sizes.fullHeight)];
}

// 0 为周、1 为月、2 为整月。两端多出来的距离只用于回弹。
export function stageLayout(p: number, sizes: CalendarSizes) {
  const [week, month, full] = stageHeights(sizes);
  const offset = clamp(sizes.weekIndex * sizes.rowHeight, 0, month - week);
  const cardHeight = p <= 1 ? lerp(week, month, p) : lerp(month, full, p - 1);
  const fullOpacity = progress(p, 1, 2);
  return {
    cardHeight,
    monthOffset: mix(-offset, 0, p),
    monthOpacity: 1 - fullOpacity,
    fullOpacity,
    listOffset: cardHeight - month,
    listOpacity: 1 - fullOpacity,
  };
}

export function dragStage(height: number, sizes: CalendarSizes, start: number) {
  const points = stageHeights(sizes);
  const [week, month, full] = points;
  const edge = clamp(height, points[Math.max(0, start - 1)], points[Math.min(2, start + 1)]);
  const y = edge + rubberBand(height - edge, sizes.rowHeight * 0.6);
  return y < month ? (y - week) / (month - week) : 1 + (y - month) / (full - month);
}

export function pageOffset(x: number, stride: number, canPrev: boolean, canNext: boolean) {
  const edge = clamp(x, canNext ? -stride : 0, canPrev ? stride : 0);
  return edge + rubberBand(x - edge, stride / 4);
}

export function pageHeight(x: number, stride: number, current: number, prev: number, next: number) {
  return mix(current, (x > 0 ? prev : next) || current, Math.abs(x) / Math.max(1, stride));
}
