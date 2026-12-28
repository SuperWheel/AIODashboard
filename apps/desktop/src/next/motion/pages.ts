import { createContext } from "react";
import { diagonalOrder, staggerDelay } from "./physics";
import { DURATION, STAGGER } from "./tokens";

// 和推入子页同一个时长，两种换页手感一致。
export const PAGE_DURATION = DURATION.push;
const ENTRY_WINDOW = PAGE_DURATION + DURATION.slow;
const SLIDE = 28;
const RISE = 14;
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

type Direction = -1 | 0 | 1;
export type PageEntry = { direction: Direction; started: number };
// false 表示离场或隐藏，不消耗卡片首次播放的机会。
export const PageEntryContext = createContext<PageEntry | false | undefined>(undefined);

export function enterMotion(entry: PageEntry | undefined, now: number) {
  if (entry?.direction && now - entry.started <= ENTRY_WINDOW) {
    return { translate: entry.direction * SLIDE + "px 0", duration: DURATION.base };
  }
  return { translate: "0 " + RISE + "px", opacity: 0, duration: DURATION.slow };
}

export type PageTrack<K> = { slots: Map<K, number>; from: number };

export function restingTrack<K>(page: K): PageTrack<K> {
  return { slots: new Map([[page, 0]]), from: 0 };
}

// slot 是相对目标页的整屏位置，所有页面共用同一个剩余位移。
export function pageOffset(from: number, progress: number) {
  return from * (1 - progress);
}

export function slideTrack<K>(track: PageTrack<K>, progress: number, page: K, direction: Direction): PageTrack<K> {
  if (!direction) return restingTrack(page);
  const offset = pageOffset(track.from, progress);
  const visible = [...track.slots].filter(([, slot]) => Math.abs(slot + offset) < 1);
  // 点回可见页就原路返回；新页接在可见边缘，屏外的旧页不再带回来。
  const edge = direction > 0 ? Math.ceil(-offset) : Math.floor(-offset);
  const target = visible.find(([key]) => key === page)?.[1] ?? edge + direction;
  const slots = new Map<K, number>();
  for (const [key, slot] of visible) slots.set(key, slot - target);
  slots.set(page, 0);
  return { slots, from: offset + target };
}

// 始终按底栏次序排。节点在 DOM 里换位会丢掉滚动位置。
export function mountedPages<K>(order: readonly K[], keepAlive: readonly K[], slots: ReadonlyMap<K, number>) {
  return [...new Set([...order, ...keepAlive, ...slots.keys()])].filter(key => slots.has(key) || keepAlive.includes(key));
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
