import { expect, it } from "vitest";
import { adjacent, awayFromEdges, underlineCenter } from "./navigation";
import { periodsOf } from "./periods";

it.each(["week", "month", "year"] as const)("%s 向右取前一项，向左取后一项，两端都不循环", scope => {
  const periods = periodsOf(scope, "2026-12-26");
  expect(adjacent(periods, 1, -1)?.key).toBe("rolling");
  expect(adjacent(periods, 1, 1)).toBe(periods[2]);
  expect(adjacent(periods, 0, -1)).toBeUndefined();
  expect(adjacent(periods, periods.length - 1, 1)).toBeUndefined();
});

it("下划线在实际中心间插值，松手换原点后位置连续，边缘阻尼不越界", () => {
  const centers = [34, 111, 167, 244];
  expect(underlineCenter(centers, 1, -0.25)).toBe(125);
  expect(underlineCenter(centers, 2, 0.75, 1)).toBe(125);
  expect(underlineCenter(centers, 1, 0.5)).toBe(72.5);
  expect(underlineCenter(centers, 0, 0.15)).toBe(34);
  expect(underlineCenter(centers, 3, -0.2)).toBe(244);
  expect(underlineCenter(centers, 2, -1.1)).toBe(244);
});

it("隔项点击沿原项和目标中心连线移动", () => {
  const centers = [30, 120, 180, 230];
  expect([1, 0.5, 0].map(x => underlineCenter(centers, 3, x, 0))).toEqual([30, 130, 230]);
  expect(underlineCenter(centers, 0, -0.25, 3)).toBe(80);
});

it("左右 24px 留给系统", () => {
  expect([0, 24, 25, 365, 366, 390].map(x => awayFromEdges(x, 390)))
    .toEqual([false, false, true, true, false, false]);
});
