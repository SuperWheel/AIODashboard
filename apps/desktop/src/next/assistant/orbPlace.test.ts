import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyOrbSwipe } from "./gesture";
import { dragLift, dropLift, orbBottom, parseLift, readLift, saveLift, swipeGain } from "./orbPlace";

afterEach(() => vi.unstubAllGlobals());

describe("小球的位置", () => {
  it("存坏了、没存过或低于底栏时回到默认位置", () => {
    for (const text of [null, "", "abc", "-40", "NaN", "Infinity"]) expect(parseLift(text)).toBe(0);
    expect(parseLift("213.6")).toBe(214);
  });

  it("存了再读还在原处；读写都失败时用默认位置", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    });
    expect(readLift()).toBe(0);
    saveLift(320.4);
    expect(readLift()).toBe(320);
    const broken = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: broken, setItem: broken });
    expect(() => saveLift(1)).not.toThrow();
    expect(readLift()).toBe(0);
  });

  it("样式里兜底：不高过状态栏", () => {
    expect(orbBottom(200)).toBe(
      "min(calc(98px + var(--as-lift, 0px) + 200px), calc(100% - var(--nx-safe-t, 0px) - 72px))"
    );
  });
});

describe("小球拖动", () => {
  it("范围内跟手，屏幕变矮时从样式夹住的位置起拖", () => {
    expect(dragLift(200, -41, 400)).toBe(241);
    expect(dragLift(200, 41, 400)).toBe(159);
    expect(dragLift(600, 15, 400)).toBe(385);
    expect(dragLift(600, 0, 700)).toBe(600);
  });

  it("越界时上下都有阻尼，拉得越远越难拉，松手回到边界", () => {
    const high = dragLift(400, -40, 400);
    const low = dragLift(0, 40, 400);
    expect(high).toBeGreaterThan(400);
    expect(high).toBeLessThan(440);
    expect(low).toBeCloseTo(400 - high);
    expect(dragLift(0, 80, 400)).toBeGreaterThan(2 * low);
    expect(dropLift(high, 400, -2000)).toEqual({ lift: 400, velocity: 0 });
    expect(dropLift(low, 400, 2000)).toEqual({ lift: 0, velocity: 0 });
    expect(dropLift(12, 0, 100)).toEqual({ lift: 0, velocity: 0 });
  });

  it("快甩也不改变落点，打断时不带速度，落点与存储精度一致", () => {
    expect(dropLift(120.6, 400, 5000)).toEqual({ lift: 121, velocity: 200 });
    expect(dropLift(120.6, 400, -5000)).toEqual({ lift: 121, velocity: -200 });
    expect(dropLift(120.6, 400, 0)).toEqual({ lift: 121, velocity: 0 });
  });
});

describe("停在高处时上滑取消", () => {
  it("上面够宽时不放大", () => {
    expect(swipeGain(700)).toBe(1);
    expect(swipeGain(96)).toBe(1);
  });

  it("最高处也能在滑到屏幕边之前取消", () => {
    for (const room of [40, 60, 90]) {
      expect(classifyOrbSwipe("send", -(room - 12) * swipeGain(room))).toBe("cancel");
    }
  });
});
