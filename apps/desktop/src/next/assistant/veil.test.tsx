import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { GlassVeil } from "./GlassVeil";
import { tintStops, VEIL } from "./veil";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

it("对话展开时模糊在 16% 内到位，底色走缓入缓出那一条", () => {
  expect(VEIL.chat).toEqual({ light: [0, 5], medium: [3, 10], heavy: [6, 16], tint: "eased" });
});

it("其他画面照旧：起止点和画板一致", () => {
  expect(VEIL.intro).toEqual({ light: [22, 32.2], medium: [28.8, 42.4], heavy: [37.3, 56], tint: "linear" });
  expect(VEIL.history).toEqual({ light: [0, 6], medium: [4, 12], heavy: [9, 20], tint: "linear" });
  expect(VEIL.voice).toEqual({ light: [16, 25.6], medium: [22.4, 35.2], heavy: [30.4, 48], tint: "linear" });
});

it("只亮当前这一种底色；收起时整层隐藏", () => {
  const html = renderToStaticMarkup(<GlassVeil view="chat" />);
  expect(html).toContain('data-open="true"');
  expect(html).toMatch(/as-veil-linear" data-on="false"/);
  expect(html).toMatch(/as-veil-eased" data-on="true"/);
  expect(html).toContain("--as-h1:16%");
  expect(renderToStaticMarkup(<GlassVeil view={null} />)).toContain('data-open="false"');
});

it("四个画面保留各自的底色坐标，切换只点亮其中一张", () => {
  for (const view of Object.keys(VEIL) as (keyof typeof VEIL)[]) {
    const html = renderToStaticMarkup(<GlassVeil view={view} />);
    expect(html.match(/data-on="true"/g)).toHaveLength(1);
    expect(html.match(/<canvas width="32"/g)).toHaveLength(4);
    for (const key of Object.keys(VEIL) as (keyof typeof VEIL)[]) {
      expect(html).toContain(`as-veil-${VEIL[key].tint}" data-on="${view === key}"`);
      if (key !== "chat") expect(tintStops(key)).toEqual([
        [VEIL[key].light[1], "rgb(244 246 248 / 0)"],
        [VEIL[key].heavy[1], "rgb(244 246 248 / 0.84)"],
        [100, "rgb(244 246 248 / 0.96)"],
      ]);
    }
  }
  expect(tintStops("chat").map(([at]) => at)).toEqual([2, 8, 14, 20, 26, 32, 38, 46, 100]);
});
