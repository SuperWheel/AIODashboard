import { describe, expect, it } from "vitest";
import {
  cellGroups, enterDelay, enterMotion, mountedPages, pageDirection, pageOffset, restingTrack, slideTrack, stackFrames,
  type PageTrack,
} from "./pages";
import { DURATION } from "./tokens";

describe("各页在 DOM 里的次序", () => {
  const order = ["home", "todo", "calendar", "stats"];
  it("换页前后保活的页都不挪位，滚动位置才留得住", () => {
    const rest = mountedPages(order, ["home"], restingTrack("todo").slots);
    const moving = mountedPages(order, ["home"], slideTrack(restingTrack("stats"), 0, "todo", -1).slots);
    expect(rest).toEqual(["home", "todo"]);
    expect(moving).toEqual(["home", "todo", "stats"]);
  });
  it("不保活也不在轨道上的页不挂载", () => {
    expect(mountedPages(order, [], restingTrack("calendar").slots)).toEqual(["calendar"]);
  });
});

describe("切页方向", () => {
  const order = ["home", "todo", "calendar", "stats", "settings"];
  it("按页面次序决定方向，跨多页只移动一段", () => {
    expect(pageDirection(order, "home", "todo")).toBe(1);
    expect(pageDirection(order, "todo", "home")).toBe(-1);
    expect(pageDirection(order, "todo", "stats")).toBe(1);
    expect(pageDirection(order, "stats", "home")).toBe(-1);
  });
  it("同页或次序未知时不偏移", () => {
    expect(pageDirection(order, "todo", "todo")).toBe(0);
    expect(pageDirection(order, "missing", "todo")).toBe(0);
    expect(pageDirection(order, "todo", "missing")).toBe(0);
  });
});

describe("整屏平移", () => {
  function at(track: PageTrack<string>, key: string, progress: number) {
    return track.slots.get(key)! + pageOffset(track.from, progress);
  }

  it.each([1, -1] as const)("方向 %i 时新旧页在每个进度都紧贴", direction => {
    const track = slideTrack(restingTrack("a"), 0, "b", direction);
    expect(at(track, "a", 0)).toBe(0);
    expect(at(track, "b", 0)).toBe(direction);
    expect(at(track, "a", 1)).toBe(-direction);
    expect(at(track, "b", 1)).toBe(0);
    for (const progress of [0, 0.13, 0.5, 0.86, 1]) {
      const a = at(track, "a", progress);
      const b = at(track, "b", progress);
      expect(b - a).toBeCloseTo(direction);
      expect(Math.abs(a) + Math.abs(b)).toBeCloseTo(1);
    }
  });

  const first = slideTrack(restingTrack("a"), 0, "b", 1);
  it("点回总览从原位置折返，刚启动就返回无需再滑", () => {
    const back = slideTrack(first, 0.36, "a", -1);
    expect(at(back, "a", 0)).toBeCloseTo(-0.36);
    expect(at(back, "b", 0)).toBeCloseTo(0.64);
    expect(at(back, "a", 1)).toBe(0);
    expect(at(back, "b", 1)).toBe(1);
    expect(slideTrack(first, 0, "a", -1)).toEqual(restingTrack("a"));
  });

  it.each([1, -1] as const)("第三页从 %i 侧接入，两张旧页同时按最新方向离开", direction => {
    const next = slideTrack(first, 0.4, "c", direction);
    for (const key of ["a", "b"]) {
      expect(at(next, key, 0)).toBeCloseTo(at(first, key, 0.4));
      expect(at(next, key, 1) * direction).toBeLessThanOrEqual(-1);
    }
    for (const progress of [0, 0.31, 0.8, 1]) {
      expect(at(next, "b", progress) - at(next, "a", progress)).toBeCloseTo(1);
      const edge = direction > 0 ? "b" : "a";
      expect(at(next, "c", progress) - at(next, edge, progress)).toBeCloseTo(direction);
    }
    expect(at(next, "c", 1)).toBe(0);
  });

  it("屏外旧页不再被带回，无方向则直接切换", () => {
    const next = slideTrack(first, 0.5, "c", 1);
    const back = slideTrack(next, 0.8, "b", -1);
    expect([...back.slots.keys()]).toEqual(["b", "c"]);
    expect(slideTrack(next, 0.1, "other", 0)).toEqual(restingTrack("other"));
  });
});

describe("子页返回", () => {
  it("子页跟手移动，底页按比例回正并恢复亮度", () => {
    expect(stackFrames(0).back.translate).toBe("-22% 0");
    expect(stackFrames(0.5).front.translate).toBe("50% 0");
    expect(stackFrames(0.5).back.translate).toBe("-11% 0");
    expect(stackFrames(0.5).back.opacity).toBeCloseTo(0.94);
    expect(stackFrames(1).back).toMatchObject({ translate: "0% 0", opacity: 1 });
  });
});

describe("错峰进场", () => {
  it.each([1, -1] as const)("刚换页或数据晚到时从 %i 侧进场，不改变透明度", direction => {
    for (const now of [100, 250, 600]) {
      const motion = enterMotion({ direction, started: 100 }, now);
      expect(motion.translate).toBe(direction * 28 + "px 0");
      expect(motion).not.toHaveProperty("opacity");
    }
  });
  it("启动、独立使用、无方向或已超时都保留上浮", () => {
    const rise = { translate: "0 14px", opacity: 0, duration: DURATION.slow };
    expect(enterMotion(undefined, 100)).toEqual(rise);
    expect(enterMotion({ direction: 0, started: 100 }, 101)).toEqual(rise);
    expect(enterMotion({ direction: 1, started: 100 }, 1100)).toEqual(rise);
  });
  it("首项无延迟，长列表也在 240 毫秒内结束", () => {
    expect(enterDelay(0, 1)).toBe(0);
    expect(enterDelay(1, 3)).toBeGreaterThan(0);
    expect(enterDelay(99, 100)).toBeLessThanOrEqual(240);
  });
  it("对角线分组覆盖不满一行的尾部", () => {
    expect(cellGroups(9, "diagonal", 4).map(g => g.indices)).toEqual([
      [0], [1, 4], [2, 5, 8], [3, 6], [7],
    ]);
    expect(cellGroups(0, "diagonal", 7)).toEqual([]);
    expect(cellGroups(3, "diagonal", 0)).toEqual(cellGroups(3, "index", 3));
  });
  it.each(["diagonal", "index"] as const)("%s 模式下 371 格无重复遗漏，含动画不超过 420 毫秒", order => {
    const groups = cellGroups(371, order, 53);
    expect(groups).toHaveLength(order === "index" ? 371 : 59);
    expect(groups.flatMap(g => g.indices).sort((a, b) => a - b)).toEqual(Array.from({ length: 371 }, (_, i) => i));
    expect(groups[0].delay).toBe(0);
    groups.forEach(({ delay }, i) => {
      if (i) expect(delay).toBeGreaterThan(groups[i - 1].delay);
      expect(delay + DURATION.base).toBeLessThanOrEqual(420);
    });
  });
});
