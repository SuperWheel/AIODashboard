import { progress } from "./physics";

/** 上滑多少像素收完 */
export const PIN_DISTANCE = 64;
// 暂停动画只用时间标尺，不随时钟播放。
export const PIN_DURATION = 1000;

/** 滚动区顶上的淡出，上滑多少像素到最强。没滚动时是 0，内容完全清楚 */
export const EDGE_FADE_DISTANCE = 24;
export const EDGE_FADE_RANGE = [0, EDGE_FADE_DISTANCE / PIN_DISTANCE] as const;
export const EDGE_FADE_FRAMES = [{ "--mo-edge-fade": 0 }, { "--mo-edge-fade": 1 }];

export type PinPose = {
  x?: number;
  y?: number;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  opacity?: number;
};

export function pinProgress(scrollTop: number) {
  return progress(scrollTop, 0, PIN_DISTANCE);
}

export function pinRange(start = 0, end = 1) {
  return { rangeStart: start * PIN_DISTANCE + "px", rangeEnd: end * PIN_DISTANCE + "px" };
}

export function pinTime(value: number, start = 0, end = 1) {
  return progress(value, start, end) * PIN_DURATION;
}

export function pinInert(swap: "in" | "out", value: number) {
  return swap === "out" ? value >= 0.5 : value < 0.5;
}

// 两端各自从原样补齐。单轴缩放优先，位移不跟着缩放。
function frame({ x = 0, y = 0, scale = 1, scaleX = scale, scaleY = scale, opacity = 1 }: PinPose = {}) {
  const transform = x || y || scaleX !== 1 || scaleY !== 1
    ? `translate(${x}px, ${y}px) scale(${scaleX}, ${scaleY})`
    : "none";
  return { transform, opacity };
}

export function pinFrames(from?: PinPose, to?: PinPose) {
  return [frame(from), frame(to)] as const;
}
