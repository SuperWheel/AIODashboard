import { expect, it } from "vitest";
import { atRowEnd, pullDistance } from "./pull";

it("不足一屏和亚像素滚动都能拉到头", () => {
  expect(atRowEnd(0, 0)).toBe(true);
  expect(atRowEnd(55.5, 56)).toBe(true);
  expect(atRowEnd(54, 56)).toBe(false);
});

it("到阈值触发，再拉有阻尼，回退解除", () => {
  expect(pullDistance(-10, 56)).toEqual({ offset: 0, armed: false });
  expect(pullDistance(56, 56)).toEqual({ offset: 44.8, armed: true });
  expect(pullDistance(110, 56).offset).toBeGreaterThan(56);
  expect(pullDistance(110, 56).offset).toBeLessThan(110);
  expect(pullDistance(55, 56).armed).toBe(false);
});
