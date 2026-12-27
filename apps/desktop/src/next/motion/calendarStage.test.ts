import { expect, it } from "vitest";
import { dragStage, pageHeight, pageOffset, stageHeights, stageLayout } from "./calendarStage";

const sizes = { weekIndex: 3, rowHeight: 48, monthHeight: 240, chromeHeight: 64, fullHeight: 638 };

it("周历保留选中行，整月隐藏清单", () => {
  expect(stageHeights(sizes)).toEqual([112, 304, 638]);
  expect(stageLayout(0, sizes)).toEqual({
    cardHeight: 112, monthOffset: -144, monthOpacity: 1, fullOpacity: 0, listOffset: -192, listOpacity: 1,
  });
  expect(stageLayout(1, sizes)).toMatchObject({ cardHeight: 304, monthOffset: 0, listOffset: 0 });
  expect(stageLayout(2, sizes)).toMatchObject({ cardHeight: 638, monthOpacity: 0, listOpacity: 0, fullOpacity: 1 });
});

it("每一像素连续，透明度互补，跨过月历时不跳动", () => {
  for (let y = 112; y <= 638; y++) {
    const layout = stageLayout(dragStage(y, sizes, 1), sizes);
    expect(layout.cardHeight).toBeCloseTo(y);
    expect(layout.monthOpacity + layout.fullOpacity).toBe(1);
    expect(layout.listOffset).toBeCloseTo(y - 304);
  }
  expect(stageLayout(0.5, sizes).monthOffset).toBe(-72);
  expect(stageLayout(1.5, sizes).listOpacity).toBe(0.5);
});

it("极端拉动有阻尼，单次拖动不越过相邻档，迟到数据不产生除零", () => {
  expect(dragStage(-1000, sizes, 0)).toBeLessThan(0);
  expect(dragStage(-1000, sizes, 2)).toBeGreaterThan(0.8);
  expect(dragStage(2000, sizes, 0)).toBeLessThan(1.1);
  expect(dragStage(2000, sizes, 2)).toBeGreaterThan(2);
  expect(Number.isFinite(dragStage(112, { ...sizes, monthHeight: 0, fullHeight: 0 }, 0))).toBe(true);
  expect(stageLayout(0, { ...sizes, weekIndex: 9 }).monthOffset).toBe(-192);
});

it("横向分页的边缘阻尼和不同周数的高度插值", () => {
  expect(pageOffset(-120, 300, false, true)).toBe(-120);
  expect(pageOffset(120, 300, false, true)).toBeLessThan(75);
  expect(pageOffset(-600, 300, true, true)).toBeGreaterThan(-375);
  expect(pageHeight(150, 300, 240, 288, 240)).toBe(264);
  expect(pageHeight(-300, 300, 240, 240, 288)).toBe(288);
  expect(pageHeight(-300, 300, 240, 240, 0)).toBe(240);
});
