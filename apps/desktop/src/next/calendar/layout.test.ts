import { describe, expect, it } from "vitest";
import {
  cardHeights, gridGeometry, overflowsLine, popoverBox, progressOf, ROW, visibleLines, workLevel,
} from "./layout";

describe("卡片几何", () => {
  // 390×844：卡片顶边 120，底栏上沿 758
  const heights = cardHeights(5, 638);

  it("三档高度与画板一致", () => {
    expect(heights).toEqual([110, 302, 638]);
    expect(cardHeights(6, 200)[2]).toBeGreaterThan(cardHeights(6, 200)[1]);
  });
  it("高度与进度互相对应", () => {
    expect([80, 110, 206, 302, 470, 638, 700].map((h) => progressOf(h, heights)))
      .toEqual([0, 0, 0.5, 1, 1.5, 2, 2]);
  });
  it("单周只露出选中那一行，整月展开时行高铺满", () => {
    expect(gridGeometry(110, 0, 5, 3)).toMatchObject({ view: ROW, row: ROW, shift: -144 });
    expect(gridGeometry(302, 1, 5, 3)).toMatchObject({ view: 238, row: ROW, shift: 0 });
    const full = gridGeometry(638, 2, 5, 3);
    expect(full).toMatchObject({ view: 581, shift: 0 });
    expect(full.row * 5 + 8).toBeCloseTo(full.view);
  });
});

describe("格子内容", () => {
  it("工作量分档与总览热力图一致", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 12].map(workLevel)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });
  it("五行的月份最多三条，再多写 +N；六行放不下时让出一条", () => {
    expect([0, 3, 4, 6].map((n) => visibleLines(n, 114.6)))
      .toEqual([{ shown: 0, more: 0 }, { shown: 3, more: 0 }, { shown: 3, more: 1 }, { shown: 3, more: 3 }]);
    expect(visibleLines(3, 95)).toEqual({ shown: 3, more: 0 });
    expect(visibleLines(5, 95)).toEqual({ shown: 2, more: 3 });
    expect(visibleLines(5, 40)).toEqual({ shown: 0, more: 5 });
  });
  it("四个汉字放得下，五个要渐隐", () => {
    expect(overflowsLine("财管习题", 41)).toBe(false);
    expect(overflowsLine("回导师邮件", 41)).toBe(true);
    expect(overflowsLine("CPA 6", 41)).toBe(false);
  });
});

describe("当天小卡片", () => {
  const bounds = { width: 390, top: 120, bottom: 758 };
  it("26 号那一格与画板位置一致", () => {
    expect(popoverBox({ x: 289, y: 560 }, bounds)).toMatchObject({ left: 134, top: 396 });
  });
  it("四角都收在月历和底栏之间", () => {
    expect(popoverBox({ x: 53, y: 170 }, bounds)).toEqual({ left: 26, top: 120, origin: "27px 50px" });
    expect(popoverBox({ x: 337, y: 700 }, bounds)).toMatchObject({ left: 134, top: 396 });
  });
});
