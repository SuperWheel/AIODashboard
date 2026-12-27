import { describe, expect, it } from "vitest";
import { cellGroups, enterDelay, pageDirection, stackFrames } from "./pages";
import { DURATION } from "./tokens";

describe("切页方向", () => {
  const order = ["home", "todo", "calendar", "stats", "settings"];
  it("按页面次序决定方向，跨多页只移动一段", () => {
    expect(pageDirection(order, "home", "todo")).toBe(1);
    expect(pageDirection(order, "todo", "stats")).toBe(1);
    expect(pageDirection(order, "stats", "home")).toBe(-1);
  });
  it("同页或次序未知时不偏移", () => {
    expect(pageDirection(order, "todo", "todo")).toBe(0);
    expect(pageDirection(order, "missing", "todo")).toBe(0);
    expect(pageDirection(order, "todo", "missing")).toBe(0);
  });
});

describe("子页返回", () => {
  it("子页跟手移动，底页按比例回正并恢复亮度", () => {
    expect(stackFrames(0).back.translate).toBe("-22% 0");
    expect(stackFrames(0.5).front.translate).toBe("50% 0");
    expect(stackFrames(0.5).back.translate).toBe("-11% 0");
    expect(stackFrames(0.5).back.opacity).toBeCloseTo(0.94);
    expect(stackFrames(1).back).toMatchObject({ translate: "0% 0", opacity: 1 });
  });
});

describe("错峰进场", () => {
  it("首项无延迟，长列表也在 240 毫秒内结束", () => {
    expect(enterDelay(0, 1)).toBe(0);
    expect(enterDelay(1, 3)).toBeGreaterThan(0);
    expect(enterDelay(99, 100)).toBeLessThanOrEqual(240);
  });
  it("对角线分组覆盖不满一行的尾部", () => {
    expect(cellGroups(9, "diagonal", 4).map(g => g.indices)).toEqual([
      [0], [1, 4], [2, 5, 8], [3, 6], [7],
    ]);
    expect(cellGroups(0, "diagonal", 7)).toEqual([]);
    expect(cellGroups(3, "diagonal", 0)).toEqual(cellGroups(3, "index", 3));
  });
  it.each(["diagonal", "index"] as const)("%s 模式下 371 格无重复遗漏，含动画不超过 420 毫秒", order => {
    const groups = cellGroups(371, order, 53);
    expect(groups).toHaveLength(order === "index" ? 371 : 59);
    expect(groups.flatMap(g => g.indices).sort((a, b) => a - b)).toEqual(Array.from({ length: 371 }, (_, i) => i));
    expect(groups[0].delay).toBe(0);
    groups.forEach(({ delay }, i) => {
      if (i) expect(delay).toBeGreaterThan(groups[i - 1].delay);
      expect(delay + DURATION.base).toBeLessThanOrEqual(420);
    });
  });
});
