import { describe, expect, it } from "vitest";
import { buttonMetrics, maskStops, swipeOffset, swipeSettle } from "./swipe";
import { SWIPE } from "./tokens";

describe("左滑删除", () => {
  it("短滑按位置和速度吸附，速度不能替代越线", () => {
    expect(swipeSettle(25, 0)).toBe("closed");
    expect(swipeSettle(40, 0)).toBe("open");
    expect(swipeSettle(15, 200)).toBe("open");
    expect(swipeSettle(60, -200)).toBe("closed");
    expect(swipeSettle(-2, 900)).toBe("closed");
    expect(swipeSettle(SWIPE.full - 1, 2000)).toBe("open");
    expect(swipeSettle(SWIPE.full, -450)).toBe("delete");
  });

  it("向右小幅回弹，极长左滑仍保留卡面", () => {
    expect(swipeOffset(-2000, 324)).toBeGreaterThan(-18);
    expect(swipeOffset(-10, 324)).toBeLessThan(0);
    expect(swipeOffset(210, 324)).toBe(210);
    expect(swipeOffset(2000, 324)).toBeLessThan(324);
    expect(swipeOffset(60, 0)).toBe(0);
  });

  it("两块画板之间连续插值，静止和右拉无蒙版", () => {
    expect(maskStops(0, 324)).toBeNull();
    expect(maskStops(-8, 324)).toBeNull();
    expect(maskStops(32, 324)).toEqual([8, 18, 26]);
    expect(maskStops(64, 324)).toEqual([16, 36, 52]);
    expect(maskStops(137, 324)).toEqual([19.5, 45.5, 65]);
    expect(maskStops(210, 324)).toEqual([23, 55, 78]);
    expect(maskStops(500, 324)).toEqual([23, 55, 78]);
    expect(maskStops(64, 0)).toBeNull();
  });

  it("圆钮渐显，长滑两侧各留 8px", () => {
    expect(buttonMetrics(-3, 324)).toEqual({ width: 48, opacity: 0, scale: 0.6, full: false });
    expect(buttonMetrics(32, 324)).toEqual({ width: 48, opacity: 0.5, scale: 0.8, full: false });
    expect(buttonMetrics(64, 324)).toEqual({ width: 48, opacity: 1, scale: 1, full: false });
    expect(buttonMetrics(210, 324)).toEqual({ width: 194, opacity: 1, scale: 1, full: true });
    expect(buttonMetrics(400, 150).full).toBe(false);
  });
});
