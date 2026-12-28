import { describe, expect, it } from "vitest";
import { buttonMetrics, maskStops, swipeOffset, swipeSettle } from "./swipe";
import { SWIPE } from "./tokens";

describe("左滑编辑和删除", () => {
  it("短滑按位置和速度吸附，速度不能替代越线", () => {
    expect(swipeSettle(59, 0)).toBe("closed");
    expect(swipeSettle(61, 0)).toBe("open");
    expect(swipeSettle(30, 200)).toBe("open");
    expect(swipeSettle(90, -200)).toBe("closed");
    expect(swipeSettle(-2, 900)).toBe("closed");
    expect(swipeSettle(189, 2000)).toBe("open");
    expect(swipeSettle(190, -450)).toBe("delete");
  });

  it("向右小幅回弹，极长左滑仍保留卡面", () => {
    expect(swipeOffset(-2000, 324)).toBeGreaterThan(-18);
    expect(swipeOffset(-10, 324)).toBeLessThan(0);
    expect(swipeOffset(210, 324)).toBe(210);
    expect(swipeOffset(2000, 324)).toBeLessThan(324);
    expect(swipeOffset(60, 0)).toBe(0);
  });

  it("静止、右拉或行宽为零时无蒙版", () => {
    expect(maskStops(0, 324)).toBeNull();
    expect(maskStops(-8, 324)).toBeNull();
    expect(maskStops(120, 0)).toBeNull();
  });

  it.each([
    // 位移、三个色标位置、中间两档透明度、模糊宽度
    [60, 3.5, 8.5, 12, 0.42, 0.84, 12],
    [120, 7, 17, 24, 0.42, 0.84, 24],
    [165, 15, 36, 51, 0.30, 0.75, 32],
    [210, 23, 55, 78, 0.18, 0.66, 40],
    [500, 23, 55, 78, 0.18, 0.66, 40],
  ])("滑出 %ipx 时蒙版和模糊跟手变化", (x, first, second, end, firstAlpha, secondAlpha, blur) => {
    expect(maskStops(x, 324)).toEqual({
      first, second, end, firstAlpha: expect.closeTo(firstAlpha), secondAlpha: expect.closeTo(secondAlpha), blur,
    });
  });

  it("两枚圆钮渐显，删除钮拉长时编辑钮缩小并在覆盖前淡出", () => {
    for (const [x, opacity, scale] of [[-3, 0, 0.6], [60, 0.5, 0.8], [120, 1, 1]]) {
      expect(buttonMetrics(x, 324)).toMatchObject({
        width: 48, opacity, scale, editOpacity: opacity, editScale: scale, full: false,
      });
    }
    const partial = buttonMetrics(140, 324);
    expect(partial.editOpacity).toBeGreaterThan(0);
    expect(partial.editOpacity).toBeLessThan(1);
    expect(partial.editScale).toBeLessThan(1);
    expect(buttonMetrics(156, 324).editOpacity).toBe(0);
    expect(buttonMetrics(400, 150).full).toBe(false);
  });

  it("删除钮从圆形平滑过渡到两侧各留 8px，越线才显示松手删除", () => {
    expect(buttonMetrics(120, 324).width).toBe(48);
    expect(buttonMetrics(155, 324).width).toBeCloseTo(102.25);
    expect(buttonMetrics(189, 324).full).toBe(false);
    expect(buttonMetrics(190, 324)).toMatchObject({ width: 174, full: true });
    expect(buttonMetrics(210, 324)).toMatchObject({ width: 194, full: true });
    const delta = (x: number) => buttonMetrics(x, 324).width - buttonMetrics(x - 1, 324).width;
    for (let x = 1; x <= 210; x++) {
      expect(delta(x)).toBeGreaterThanOrEqual(0);
      expect(delta(x)).toBeLessThan(2.5);
    }
    expect(delta(121)).toBeCloseTo(0, 0);
    expect(delta(190)).toBeCloseTo(1, 1);
  });

  it("单钮仍在 64px 停住、170px 越线，保留原蒙版和宽度", () => {
    const single = SWIPE.single;
    expect(single).toEqual({ reveal: 64, full: 170 });
    expect(swipeSettle(31, 0, single)).toBe("closed");
    expect(swipeSettle(33, 0, single)).toBe("open");
    expect(swipeSettle(169, 2000, single)).toBe("open");
    expect(swipeSettle(170, -450, single)).toBe("delete");
    expect(maskStops(32, 324, single)).toMatchObject({ first: 8, second: 18, end: 26 });
    expect(maskStops(64, 324, single)).toEqual({
      first: 16, second: 36, end: 52, firstAlpha: 0.18, secondAlpha: 0.66, blur: 40,
    });
    expect(maskStops(137, 324, single)).toMatchObject({ first: 19.5, second: 45.5, end: 65 });
    expect(maskStops(210, 324, single)).toMatchObject({ first: 23, second: 55, end: 78 });
    expect(buttonMetrics(32, 324, single)).toMatchObject({ width: 48, opacity: 0.5, scale: 0.8 });
    expect(buttonMetrics(64, 324, single)).toMatchObject({ width: 48, opacity: 1, scale: 1 });
    expect(buttonMetrics(100, 324, single)).toMatchObject({ width: 84, full: false });
    expect(buttonMetrics(170, 324, single)).toMatchObject({ width: 154, full: true });
  });
});
