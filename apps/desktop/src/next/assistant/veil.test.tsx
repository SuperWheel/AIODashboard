import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { GlassVeil } from "./GlassVeil";
import { introCoverage, tintStops, VEIL } from "./veil";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

it("对话展开时模糊在 16% 内到位，底色走缓入缓出那一条", () => {
  expect(VEIL.chat).toEqual({ light: [0, 5], medium: [3, 10], heavy: [6, 16], tint: "eased" });
});

it("开场三层遮罩都从元素顶边开始，历史和语音仍对齐画板", () => {
  expect(VEIL.intro).toEqual({ light: [0, 5], medium: [0, 7], heavy: [0, 8], tint: "smooth" });
  expect(VEIL.history).toEqual({ light: [0, 6], medium: [4, 12], heavy: [9, 20], tint: "linear" });
  expect(VEIL.voice).toEqual({ light: [16, 25.6], medium: [22.4, 35.2], heavy: [30.4, 48], tint: "linear" });
});

it.each([
  ["键盘弹起", 238, 224], ["键盘弹起", 196, 182], ["键盘弹起", 130, 116],
  ["键盘收起", 588, 574], ["键盘收起", 546, 532], ["键盘收起", 480, 466],
] as const)("%s，开场顶边 %ipx 时实心从 %ipx 开始", (_, top, expected) => {
  const height = 914;
  const { light, medium, heavy } = introCoverage(top, height);
  const end = heavy + height * VEIL.intro.heavy[1] / 100;
  expect(end).toBeCloseTo(expected);
  expect(end).toBeLessThanOrEqual(top);
  expect(light).toBeCloseTo(Math.max(0, expected - height * 0.16));
  expect(medium).toBeCloseTo(Math.max(0, expected - height * 0.13));
});

it.each([238, 196, 130, 588, 546, 480, 145, 87.12, 77, 20, 0, -500, NaN, Infinity])(
  "开场顶边 %s 时三层位移有序且不越过屏顶", top => {
    const { light, medium, heavy } = introCoverage(top, 914);
    expect(light).toBeGreaterThanOrEqual(0);
    expect(medium).toBeGreaterThanOrEqual(light);
    expect(heavy).toBeGreaterThanOrEqual(medium);
    const end = heavy + 914 * 0.08;
    if (Number.isFinite(top) && top >= 914 * 0.08 + 14) expect(end).toBeCloseTo(top - 14);
    else expect(heavy).toBe(0);
    if (top === 77) expect(end).toBeLessThanOrEqual(77);
  },
);

it("异常尺寸和越界顶边不会无限平移", () => {
  expect(introCoverage(2000, 1000)).toEqual(introCoverage(1000, 1000));
  for (const height of [0, -1, NaN, Infinity]) {
    expect(introCoverage(130, height)).toEqual({ light: 0, medium: 0, heavy: 0 });
  }
});

it("开场底色乘上遮罩后沿 smoothstep 上升，色标之间也不会回落", () => {
  const stops = tintStops("intro");
  expect(stops.map(([at]) => at)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 100]);
  expect(stops[9][1]).toBe("rgb(244 246 248 / 0.96)");
  const alpha = stops.map(([, color]) => parseFloat(color.split(" / ")[1]));
  let last = 0;
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    expect(alpha[i] * t).toBeCloseTo(0.84 * t * t * (3 - 2 * t), 10);
    if (i === 0) continue;
    for (let j = 1; j <= 16; j++) {
      const f = j / 16;
      const result = (alpha[i - 1] * (1 - f) + alpha[i] * f) * (i - 1 + f) / 8;
      expect(result).toBeGreaterThanOrEqual(last);
      last = result;
    }
  }
  expect(last).toBe(0.84);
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
      if (key === "history" || key === "voice") expect(tintStops(key)).toEqual([
        [VEIL[key].light[1], "rgb(244 246 248 / 0)"],
        [VEIL[key].heavy[1], "rgb(244 246 248 / 0.84)"],
        [100, "rgb(244 246 248 / 0.96)"],
      ]);
    }
  }
  expect(tintStops("chat").map(([at]) => at)).toEqual([2, 8, 14, 20, 26, 32, 38, 46, 100]);
});
