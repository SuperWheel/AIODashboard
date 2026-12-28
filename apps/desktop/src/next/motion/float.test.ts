import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import DeleteBar from "../shell/DeleteBar";
import { countDirection, countPulse, floatDistance, floatEntry, widthScale } from "./float";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

it("从实际顶边算到屏幕下沿，兼容底栏、安全区和小数坐标", () => {
  expect(floatDistance(688, 844)).toBe(156);
  expect(floatDistance(758, 844)).toBe(86);
  expect(floatDistance(701.5, 812)).toBe(110.5);
  expect(floatDistance(850, 844)).toBe(0);
});

it("浮起只过冲一次，峰值为行程的 6% 到 8%，最后准确归位", () => {
  const { frames, duration } = floatEntry(156);
  expect(duration).toBeGreaterThanOrEqual(450);
  expect(duration).toBeLessThanOrEqual(550);
  expect(frames[0]).toEqual({ offset: 0, y: 156, scale: 0.86 });
  expect(frames[frames.length - 1]).toEqual({ offset: 1, y: 0, scale: 1 });
  const y = frames.map(frame => frame.y);
  const peak = Math.min(...y);
  expect(-peak / 156).toBeGreaterThanOrEqual(0.06);
  expect(-peak / 156).toBeLessThanOrEqual(0.08);
  const turn = y.indexOf(peak);
  expect(y.every((v, i) => !i || (i <= turn ? v <= y[i - 1] : v >= y[i - 1]))).toBe(true);
});

it("退场中重开，整条曲线按当前位移和缩放重算", () => {
  const { frames } = floatEntry(12, 0.98);
  expect(frames[0]).toEqual({ offset: 0, y: 12, scale: 0.98 });
  expect(frames.every(f => Math.abs(f.y) <= 12 && f.scale >= 0.98)).toBe(true);
});

it("数字增加从下方进，减少从上方进，相同不滚动", () => {
  expect(countDirection(9, 10)).toBe(1);
  expect(countDirection(10, 9)).toBe(-1);
  expect(countDirection(5, 5)).toBe(0);
});

it("位数改变时保持当前可见宽度，轻弹后缩放归一", () => {
  expect(widthScale(150, 160, 1) * 160).toBe(150);
  expect(widthScale(160, 150, 0.95) * 150).toBeCloseTo(152);
  expect(countPulse.scales[0]).toBe(1);
  expect(Math.max(...countPulse.scales)).toBe(1.035);
  expect(countPulse.scales[countPulse.scales.length - 1]).toBe(1);
});

function render(count: number, unit: "项" | "个", label: string) {
  return renderToStaticMarkup(createElement(DeleteBar, { count, unit, label, onClick() {} }));
}

it("删除条首帧只呈现当前数字，保留两页各自的读屏名称", () => {
  for (const [unit, label] of [["项", "删除选中的 3 项"], ["个", "删除选中的 3 个特殊日"]] as const) {
    const html = render(3, unit, label);
    expect(html).toContain(`aria-label="${label}"`);
    expect(html.match(/>3</g)).toHaveLength(1);
    expect(html).toContain(`>${unit}<`);
    expect(html).not.toContain("translate-x");
  }
});

it("选中数为零时没有删除条", () => {
  expect(render(0, "项", "删除选中的 0 项")).toBe("");
});
