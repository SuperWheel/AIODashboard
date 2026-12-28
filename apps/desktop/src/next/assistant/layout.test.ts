import { describe, expect, it } from "vitest";
import { fitComposer, fitCount } from "./layout";

it("建议按钮放不下的不显示，刚好放下时全部显示", () => {
  expect(fitCount([109, 109, 109], 345, 9)).toBe(3);
  expect(fitCount([109, 109, 109], 344, 9)).toBe(2);
  expect(fitCount([109, 109, 109], 90, 9)).toBe(0);
  expect(fitCount([], 90, 9)).toBe(0);
});

describe("输入框跟着内容长高", () => {
  it("一行时是原来的高度，空着也一样", () => {
    const one = { height: 21, over: false, grow: 0 };
    expect(fitComposer(21)).toEqual(one);
    expect(fitComposer(0)).toEqual(one);
  });

  it("4 行、6 行都完整显示，没有展开按钮", () => {
    expect(fitComposer(84)).toEqual({ height: 84, over: false, grow: 63 });
    expect(fitComposer(126)).toEqual({ height: 126, over: false, grow: 105 });
  });

  it("超过 6.5 行才停在 136.5px 并出现展开按钮，再多也不长高", () => {
    const full = { height: 136.5, over: true, grow: 108 };
    expect(fitComposer(147)).toEqual(full);
    expect(fitComposer(2100)).toEqual(full);
  });
});
