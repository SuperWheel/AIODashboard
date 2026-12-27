import { clamp } from "./physics";

export type Slot = { x: number; y: number; width: number; height: number };
export type Point = Pick<Slot, "x" | "y">;
export type GridSize = { columns: number; gap: number; width: number; height: number };

export function slotRect(index: number, { columns, gap, width, height }: GridSize): Slot {
  return {
    x: (index % columns) * (width + gap),
    y: Math.floor(index / columns) * (height + gap),
    width, height,
  };
}

export function hoverIndex(center: Point, slots: readonly Slot[], current: number) {
  const index = slots.findIndex(({ x, y, width, height }) =>
    Math.abs(center.x - x - width / 2) <= width * 0.46 &&
    Math.abs(center.y - y - height / 2) <= height * 0.46);
  return index < 0 ? current : index;
}

export function moveItem<T>(items: readonly T[], from: number, to: number) {
  const next = [...items];
  if (from !== to && from >= 0 && from < items.length && to >= 0 && to < items.length) {
    next.splice(to, 0, ...next.splice(from, 1));
  }
  return next;
}

export function edgeScroll(y: number, top: number, bottom: number) {
  const zone = Math.min(64, (bottom - top) / 3);
  if (zone <= 0) return 0;
  return 720 * (clamp(1 - (bottom - y) / zone) ** 2 - clamp(1 - (y - top) / zone) ** 2);
}
