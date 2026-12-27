import { expect, it } from "vitest";
import { fitCount } from "./layout";

it("建议按钮放不下的不显示，刚好放下时全部显示", () => {
  expect(fitCount([109, 109, 109], 345, 9)).toBe(3);
  expect(fitCount([109, 109, 109], 344, 9)).toBe(2);
  expect(fitCount([109, 109, 109], 90, 9)).toBe(0);
  expect(fitCount([], 90, 9)).toBe(0);
});
