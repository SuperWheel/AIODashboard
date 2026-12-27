import { describe, expect, it } from "vitest";
import { ARMED, decideAxis, dragInset, FULL, REVEAL, settle, swipeLook } from "./swipe";

describe("这次手势归谁", () => {
  it("没走够 8 像素先等着", () => {
    expect(decideAxis(-5, 3, 50, false)).toBe("pending");
  });
  it("横着往左是滑动，竖着和斜着留给滚动", () => {
    expect(decideAxis(-12, 3, 50, false)).toBe("swipe");
    expect(decideAxis(-3, 12, 50, false)).toBe("none");
    expect(decideAxis(-10, 10, 50, false)).toBe("none");
  });
  it("往右只在露着删除钮时有用", () => {
    expect(decideAxis(12, 0, 50, false)).toBe("none");
    expect(decideAxis(12, 0, 50, true)).toBe("swipe");
  });
  it("按住到长按的时间就不再当成滑动", () => {
    expect(decideAxis(-40, 0, 450, false)).toBe("none");
    expect(decideAxis(-40, 0, 449, false)).toBe("swipe");
  });
});

describe("拉动和松手", () => {
  it("不会拉到负数，拉过头后越来越沉且有上限", () => {
    expect(dragInset(-20)).toBe(0);
    expect(dragInset(100)).toBe(100);
    expect(dragInset(FULL)).toBe(FULL);
    expect(dragInset(FULL + 50)).toBe(FULL + 10);
    expect(dragInset(9999)).toBe(FULL + 24);
  });
  it("过半露出，不到一半合上，甩一下按方向", () => {
    expect(settle(REVEAL / 2, 0)).toBe("open");
    expect(settle(REVEAL / 2 - 1, 0)).toBe("closed");
    expect(settle(12, 0.8)).toBe("open");
    expect(settle(60, -0.8)).toBe("closed");
  });
  it("拉到「松手删除」就请求删除，往回拉就不算", () => {
    expect(settle(ARMED, 0)).toBe("confirm");
    expect(settle(ARMED - 1, 2)).toBe("open");
  });
});

describe("样子", () => {
  it("合上时什么都不露", () => {
    expect(swipeLook(0)).toEqual({
      button: { width: 0, height: 0, opacity: 0 }, armed: false, fade: [0, 0, 0], blur: 0,
    });
  });
  it("两个停留位置与画板一致", () => {
    expect(swipeLook(REVEAL)).toEqual({
      button: { width: 48, height: 48, opacity: 1 }, armed: false, fade: [16, 36, 52], blur: 1,
    });
    expect(swipeLook(FULL)).toEqual({
      button: { width: 196, height: 48, opacity: 1 }, armed: true, fade: [23, 55, 78], blur: 1,
    });
  });
  it("按钮不会盖到卡片上", () => {
    for (let inset = 0; inset <= FULL + 24; inset++) {
      expect(swipeLook(inset).button.width).toBeLessThanOrEqual(Math.max(0, inset - 8));
    }
  });
});
