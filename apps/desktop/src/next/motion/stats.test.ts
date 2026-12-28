import { describe, expect, it } from "vitest";
import { canPage, registerScrub, scrubOwner, countAt, nearestIndex, sliceOffset, slicePath, smoothLine } from "./stats";

describe("countAt", () => {
  it("钳制首尾，保留小数，减速到达目标", () => {
    expect(countAt(0, 4, -0.1)).toBe(0);
    expect(countAt(0, 4, 0.5)).toBe(3.5);
    expect(countAt(0, 4.1, 1.2)).toBe(4.1);
  });
  it("允许从打断处回滚", () => {
    const shown = countAt(0, 88, 0.3);
    expect(countAt(shown, -2, 0)).toBe(shown);
    expect(countAt(shown, -2, 0.5)).toBeLessThan(shown);
    expect(countAt(shown, -2, 1)).toBeCloseTo(-2);
  });
});

describe("nearestIndex", () => {
  it("空集、单点和边界", () => {
    expect(nearestIndex([], 0)).toBe(-1);
    expect(nearestIndex([2], 50)).toBe(0);
    expect(nearestIndex([2, 5], -1)).toBe(0);
    expect(nearestIndex([2, 5], 10)).toBe(1);
  });
  it("按横坐标选最近点，平局取第一项", () => {
    const points = [{ x: 9 }, { x: 1 }, { x: 6 }];
    expect(nearestIndex(points, 3.5)).toBe(1);
    expect(nearestIndex(points, 3.51)).toBe(2);
  });
});

describe("扇形", () => {
  it("正上方起顺时针，超过半圆走大弧", () => {
    expect(slicePath(0, 90, 63, 66, 66)).toBe("M66 66 L66 3 A63 63 0 0 1 129 66 Z");
    expect(slicePath(0, 270, 63, 66, 66)).toContain("A63 63 0 1 1");
  });
  it("单项闭合成无径向接缝的圆", () => {
    const path = slicePath(30, 390, 10, 0, 0);
    expect(path.match(/A10 10/g)).toHaveLength(2);
    expect(path).not.toContain("L");
    expect(path.endsWith(" Z")).toBe(true);
  });
  it("空扇形没有路径", () => {
    expect(slicePath(0, 0, 10, 10, 10)).toBe("");
    expect(slicePath(0, 90, 0, 10, 10)).toBe("");
  });
  it("沿角平分线移出，可跨 12 点", () => {
    const { x, y } = sliceOffset(0, 90);
    expect(x).toBeCloseTo(-y);
    expect(Math.hypot(x, y)).toBeCloseTo(6);
    expect(sliceOffset(350, 370, 3).y).toBeCloseTo(-3);
    expect(sliceOffset(180, 360).x).toBeCloseTo(-6);
  });
});

describe("smoothLine", () => {
  it("支持空和单点", () => {
    expect(smoothLine([])).toBe("");
    expect(smoothLine([{ x: 2, y: 4 }])).toBe("M2 4");
  });
  it("峰顶两边的控制点水平", () => {
    expect(smoothLine([{ x: 0, y: 3 }, { x: 3, y: 0 }, { x: 6, y: 3 }]))
      .toBe("M0 3 C1 2 2 0 3 0 C4 0 5 2 6 3");
  });
});

describe("折线与翻页共用的指针", () => {
  it("触摸在 160ms 前保持待定，超过 8px 才按主方向分配", () => {
    expect(scrubOwner("touch", 159, 8, 0)).toBe("pending");
    expect(scrubOwner("touch", 159, -7, 5)).toBe("page");
    expect(scrubOwner("touch", 100, 3, 10)).toBe("scroll");
    expect(scrubOwner("touch", 120, 6, 6)).toBe("scroll");
    expect(scrubOwner("touch", 160, 2, 1)).toBe("chart");
    expect(scrubOwner("touch", 180, 30, 2)).toBe("chart");
    expect(scrubOwner("mouse", 0, 0, 0)).toBe("chart");
  });

  it("先按下外层再注册内层，横移时只能有一个接管者", () => {
    const pointer = (timeStamp: number, clientX = 0, clientY = 0) =>
      ({ timeStamp, clientX, clientY, pointerType: "touch" }) as PointerEvent;
    const down = pointer(0);
    const move = pointer(50, 18);
    expect(canPage(down, move)).toBe(true);
    const early = registerScrub(down);
    expect(canPage(down, move)).toBe(true);
    expect(early()).toBe("page");
    expect(early(pointer(300, 1))).toBe("page");

    const hold = pointer(0);
    const late = registerScrub(hold);
    expect(late(pointer(100, 3))).toBe("pending");
    expect(late()).toBe("chart");
    expect(canPage(hold, pointer(220, 60))).toBe(false);

    const scroll = registerScrub(pointer(0));
    expect(scroll(pointer(100, 2, 30))).toBe("scroll");
    expect(scroll()).toBe("scroll");
  });
});
