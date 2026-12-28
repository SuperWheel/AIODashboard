import { mix } from "../motion/physics";
import type { StatsPeriod } from "./types";

export function adjacent(periods: StatsPeriod[], index: number, step: -1 | 1) {
  return periods[index + step] as StatsPeriod | undefined;
}

export function awayFromEdges(x: number, width: number) {
  return x > 24 && x < width - 24;
}

// 翻页后原页可能相隔好几项，回弹越界时没有相邻项。
export function underlineCenter(centers: number[], index: number, offset: number, from?: number) {
  const side = Math.sign(offset);
  const other = from !== undefined && Math.sign(index - from) === side ? from : index - side;
  return mix(centers[index], centers[other] ?? centers[index], Math.abs(offset));
}
