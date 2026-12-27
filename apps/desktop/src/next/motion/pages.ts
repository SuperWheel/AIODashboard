import { diagonalOrder, staggerDelay } from "./physics";
import { DURATION, STAGGER } from "./tokens";

const PARALLAX = 22;
const DIM = 0.12;
const CELL_TOTAL = 420;
export type CellOrder = "diagonal" | "index";

export function pageDirection<K>(order: readonly K[], from: K, to: K): -1 | 0 | 1 {
  const a = order.indexOf(from);
  const b = order.indexOf(to);
  if (a < 0 || b < 0 || a === b) return 0;
  return b > a ? 1 : -1;
}

export function enterDelay(index: number, count: number) {
  return staggerDelay(index, count, STAGGER.step, STAGGER.maxTotal);
}

// 同一条对角线共用一组时序，末行不满时上一行也可能最晚。
export function cellGroups(count: number, order: CellOrder, columns: number) {
  const width = Number.isInteger(columns) && columns > 0 ? columns : 1;
  const groups: number[][] = [];
  for (let i = 0; i < count; i++) {
    const group = order === "index" ? i : diagonalOrder(Math.floor(i / width), i % width);
    (groups[group] ??= []).push(i);
  }
  return groups.map((indices, i) => ({
    indices, delay: staggerDelay(i, groups.length, STAGGER.step, CELL_TOTAL - DURATION.base),
  }));
}

export function stackFrames(offset: number) {
  const covered = 1 - offset;
  return {
    front: { translate: offset * 100 + "% 0" },
    back: { translate: -covered * PARALLAX + "% 0", opacity: 1 - covered * DIM, visibility: "visible" },
  };
}
