import { clamp, progress, rubberBand } from "./physics";
import { DURATION } from "./tokens";

export type Point = { left: number; top: number };
export type Size = { width: number; height: number };
export type Rect = Point & Size;
export type Placement = "center" | "top" | "top-start" | "top-end" | "bottom" | "bottom-start" | "bottom-end";

const DISMISS_FRACTION = 0.4;
const DISMISS_SPEED = 900;
const MIN_CELL_SCALE = 0.3;
const FROST_RANGE = 0.12;
// 渐变磨砂露出来的面积大，跟着后半程淡入淡出，关闭时才不会一两帧就没了。
const MIST_RANGE = 0.5;
const RESISTANCE = 0.55;

export function clampToBounds(point: Point, size: Size, bounds: Rect): Point {
  return {
    left: clamp(point.left, bounds.left, bounds.left + Math.max(0, bounds.width - size.width)),
    top: clamp(point.top, bounds.top, bounds.top + Math.max(0, bounds.height - size.height)),
  };
}

export function placeNear(anchor: Rect, panel: Size, bounds: Rect, placement: Placement, gap = 8) {
  const dx = anchor.width - panel.width;
  const left = anchor.left + (placement.endsWith("-start") ? 0 : placement.endsWith("-end") ? dx : dx / 2);
  let top = anchor.top + (anchor.height - panel.height) / 2;
  if (placement !== "center") {
    const above = anchor.top - gap - bounds.top;
    const below = bounds.top + bounds.height - (anchor.top + anchor.height + gap);
    const preferTop = placement.startsWith("top");
    const flip = preferTop ? above < panel.height && below > above : below < panel.height && above > below;
    if (flip) {
      placement = placement.replace(/^(top|bottom)/, preferTop ? "bottom" : "top") as Placement;
    }
    top = placement.startsWith("top") ? anchor.top - gap - panel.height : anchor.top + anchor.height + gap;
  }
  return { ...clampToBounds({ left, top }, panel, bounds), placement };
}

// 锚点可以在卡片之外，菜单仍从按钮中心展开。
export function originFor(anchor: Rect | null, panel: Rect) {
  if (!anchor) return "50% 50%";
  return `${anchor.left + anchor.width / 2 - panel.left}px ${anchor.top + anchor.height / 2 - panel.top}px`;
}

export function cellScale(anchor: Size, panel: Size) {
  return {
    x: clamp(anchor.width / Math.max(1, panel.width), MIN_CELL_SCALE, 1),
    y: clamp(anchor.height / Math.max(1, panel.height), MIN_CELL_SCALE, 1),
  };
}

export function shouldDismiss(offset: number, velocity: number, height: number) {
  return velocity > DISMISS_SPEED || offset + velocity * DURATION.projection / 1000 > height * DISMISS_FRACTION;
}

// 从回弹中的位置接手，先还原橡皮筋前的距离，避免二次压缩。
export function sheetDrag(start: number, offset: number, height: number) {
  const distance = start < 0 ? start / (RESISTANCE * Math.max(0.001, 1 + start)) : start;
  const y = distance + offset / height;
  return y < 0 ? rubberBand(y, 1, RESISTANCE) : y;
}

export function sheetLayers(fraction: number) {
  return {
    panel: `translate3d(0, ${fraction * 100}%, 0)`,
    tail: `translate3d(0, ${Math.min(0, fraction) * 100}%, 0)`,
    dim: 1 - clamp(fraction),
    frost: progress(fraction, FROST_RANGE, 0),
    mist: progress(fraction, MIST_RANGE, 0),
  };
}
