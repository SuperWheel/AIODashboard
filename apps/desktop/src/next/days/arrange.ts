import { byNearness, viewDay } from "./schedule";
import type { DaysSnapshot, DayView } from "./types";

/** 没手动选过时，首页放排在最前的几张 */
export const DEFAULT_HOME_COUNT = 3;
export const MAX_HOME_COUNT = 5;

/** 按用户排的顺序；没排过按远近。排过之后新建的接在最后。 */
export function arrange({ days, order }: DaysSnapshot, today: string): DayView[] {
  const views = days.map((d) => viewDay(d, today)).sort(byNearness);
  const rank = new Map(order.map((id, i) => [id, i]));
  const at = (v: DayView) => rank.get(v.day.id) ?? order.length;
  return views.sort((a, b) => at(a) - at(b));
}

/**
 * 首页显示哪几张，规则与后端的 home_position 一致：选过的以所选为准，
 * 没选过或选中的都被删掉时，取排在最前的几张，跳过已经过去的倒数日。
 */
export function homeIds(
  ordered: string[],
  picks: string[] | null,
  past: ReadonlySet<string>,
): string[] {
  const chosen = (picks ?? []).filter((id) => ordered.includes(id)).slice(0, MAX_HOME_COUNT);
  return chosen.length > 0
    ? chosen
    : ordered.filter((id) => !past.has(id)).slice(0, DEFAULT_HOME_COUNT);
}

export function pastIds(views: DayView[]): ReadonlySet<string> {
  return new Set(views.filter((v) => v.phase === "past").map((v) => v.day.id));
}

/** 点一下选中、再点一下取消，后面的序号自动补上。选满后再点新的返回 "full"。 */
export function togglePick(picks: string[], id: string): string[] | "full" {
  if (picks.includes(id)) return picks.filter((p) => p !== id);
  return picks.length >= MAX_HOME_COUNT ? "full" : [...picks, id];
}

export function moveTo(ids: string[], id: string, target: number): string[] {
  const rest = ids.filter((x) => x !== id);
  rest.splice(target, 0, id);
  return rest;
}

/** 拖动时标题下面那句话 */
export function dropHint(
  target: number,
  id: string,
  order: string[],
  picks: string[] | null,
  past: ReadonlySet<string>,
): string {
  const home = homeIds(moveTo(order, id, target), picks, past).indexOf(id);
  const place = `松手放到第 ${target + 1} 个`;
  return home < 0 ? `${place}。` : `${place}，它会成为首页的第 ${home + 1} 张。`;
}
