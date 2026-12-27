import { describe, expect, it } from "vitest";
import { lockAxis, rubberBand, snapDetent, snapPage, snapReveal, velocityOf } from "./gesture";

const HEIGHTS = [110, 302, 638] as const;

describe("方向与速度", () => {
  it("移动不到 8px 不定方向", () => {
    expect(lockAxis(5, 5)).toBeNull();
    expect(lockAxis(9, 3)).toBe("x");
    expect(lockAxis(-3, -9)).toBe("y");
  });
  it("只看最后 100ms，停住再松手速度为 0", () => {
    const samples = [
      { t: 0, x: 0, y: 0 },
      { t: 200, x: 0, y: 200 },
      { t: 250, x: 0, y: 225 },
    ];
    expect(velocityOf(samples, 250)).toEqual({ x: 0, y: 0.5 });
    expect(velocityOf(samples, 340)).toEqual({ x: 0, y: 0 });
    expect(velocityOf(samples, 900)).toEqual({ x: 0, y: 0 });
    expect(velocityOf([], 0)).toEqual({ x: 0, y: 0 });
  });
  it("拖过头只跟三成", () => {
    expect(rubberBand(100, 110, 638)).toBeCloseTo(107);
    expect(rubberBand(648, 110, 638)).toBeCloseTo(641);
    expect(rubberBand(300, 110, 638)).toBe(300);
  });
});

describe("高度吸附", () => {
  it.each([
    [110, 0], [205, 0], [207, 1], [302, 1], [469, 1], [471, 2], [700, 2], [60, 0],
  ])("慢拖到 %i 停在第 %i 档", (height, detent) => {
    expect(snapDetent(height, 0, HEIGHTS)).toBe(detent);
  });
  it.each([
    [310, 0.5, 2, "刚过整月往下甩，展开"],
    [294, -0.5, 0, "刚离开整月往上甩，收成单周"],
    [140, 0.5, 1, "单周往下轻甩只到整月"],
    [140, 3, 2, "用力甩越过整月"],
    [600, -0.5, 1, "展开后往上轻甩回整月"],
    [660, 0.8, 2, "已经拖过最高档还往下甩"],
    [90, -0.8, 0, "已经拖过最低档还往上甩"],
  ])("%i、速度 %f → %i（%s）", (height, velocity, detent) => {
    expect(snapDetent(height, velocity, HEIGHTS)).toBe(detent);
  });
});

describe("左右滑与左滑删除", () => {
  it.each([
    [-140, 0, 1], [140, 0, -1], [-80, 0, 0], [-30, -0.6, 1], [30, 0.6, -1],
    [-200, 0.6, 0], [0, 1, 0],
  ])("位移 %i、速度 %f → %i", (dx, velocity, step) => {
    expect(snapPage(dx, velocity, 346)).toBe(step);
  });
  it("过半或往左甩露出删除钮", () => {
    expect(snapReveal(40, 0, 64)).toBe(true);
    expect(snapReveal(20, 0, 64)).toBe(false);
    expect(snapReveal(10, -0.6, 64)).toBe(true);
    expect(snapReveal(60, 0.6, 64)).toBe(false);
  });
});
