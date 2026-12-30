import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { buildHeatmap } from "../model/heatmap";
import Heatmap from "./Heatmap";

const cellStyles = (today: string, weekStart: 0 | 6) => {
  const days = [{ day: today, done_count: 3 }];
  const model = buildHeatmap({ days, streak_days: 1 }, today, 20, weekStart);
  const html = renderToStaticMarkup(<Heatmap model={model} />);
  return [...html.matchAll(/<span class="rounded-\[4px\]"(?: style="([^"]*)")?/g)].map((m) => m[1] ?? "");
};

it.each([
  ["周一", "2026-12-28", 0, 6],
  ["周三", "2026-12-30", 0, 4],
  ["周日", "2027-01-03", 0, 0],
  ["周三、每周从周日开始", "2026-12-30", 6, 3],
] as const)("今天是%s，最后一列也画满七格", (_, today, weekStart, futureCount) => {
  const cells = cellStyles(today, weekStart);
  expect(cells).toHaveLength(140);
  for (const style of cells) expect(style).toMatch(/background:var\(--nx-heat-(\d|future)\)/);

  const todayIndex = 139 - futureCount;
  expect(cells[todayIndex]).toContain("background:var(--nx-heat-2)");
  expect(cells[todayIndex]).toContain("outline:2px solid var(--aci)");
  expect(cells.filter((style) => style.includes("outline:"))).toHaveLength(1);

  // 未到的只有淡灰底，过去没完成的是白底加细描边
  const future = cells.slice(todayIndex + 1);
  expect(future).toEqual(Array(futureCount).fill("background:var(--nx-heat-future)"));
  for (const style of cells.slice(0, todayIndex)) {
    expect(style).toContain("background:var(--nx-heat-0)");
    expect(style).toContain("box-shadow:inset 0 0 0 1px");
  }
});
