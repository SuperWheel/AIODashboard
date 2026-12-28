import { describe, expect, it } from "vitest";
import { dragStage, stageHeights, stageLayout } from "../motion/calendarStage";
import { originFor } from "../motion/overlay";
import {
  FOOTER_HEIGHT, fullGrid, overflowsLine, POPOVER, popoverBox, ROW_HEIGHT, specialLineWidth, visibleLines, workLevel,
} from "./layout";

describe("卡片几何", () => {
  // 390×844：卡片顶边 120，底栏上沿 758
  const sizes = {
    weekIndex: 3, rowHeight: ROW_HEIGHT, monthHeight: ROW_HEIGHT * 5,
    chromeHeight: 31 + FOOTER_HEIGHT + 9, fullHeight: fullGrid(5, 638).fullHeight,
  };

  it("三档高度与画板一致", () => {
    expect(stageHeights(sizes)).toEqual([110, 302, 638]);
    expect(stageHeights({ ...sizes, monthHeight: 4 * ROW_HEIGHT })[1]).toBe(254);
    expect(fullGrid(6, 200).fullHeight).toBe(351);
  });
  it("吸附范围内高度与进度互相对应，两端有阻尼", () => {
    expect([110, 206, 302, 470, 638].map(h => dragStage(h, sizes, 1)))
      .toEqual([0, 0.5, 1, 1.5, 2]);
    expect(stageLayout(dragStage(80, sizes, 1), sizes).cardHeight).toBeGreaterThan(80);
    expect(stageLayout(dragStage(700, sizes, 1), sizes).cardHeight).toBeLessThan(700);
  });
  it("单周只露出选中那一行，整月展开时行高铺满", () => {
    expect(stageLayout(0, sizes)).toMatchObject({ cardHeight: 110, monthOffset: -144 });
    expect(stageLayout(1, sizes)).toMatchObject({ cardHeight: 302, monthOffset: 0 });
    expect(ROW_HEIGHT - 2).toBe(46);
    expect(sizes.monthHeight - 2).toBe(238);
    const full = fullGrid(5, 638);
    expect(full.height).toBe(581);
    expect(full.row).toBeCloseTo(114.6);
    expect(full.row * 5 + 8).toBeCloseTo(full.height);
    expect(fullGrid(6, 638).row).toBeCloseTo(571 / 6);
  });
});

describe("格子内容", () => {
  it("底色按当天条数分档，4 条以上同一档", () => {
    expect([0, 1, 2, 3, 4, 5, 12].map(workLevel)).toEqual([0, 1, 2, 3, 4, 4, 4]);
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
  it("特殊日有图标占位，三个汉字放得下，四个要渐隐", () => {
    const width = specialLineWidth((390 - 44 - 18 - 12) / 7 - 4);
    expect(overflowsLine("在一起", width)).toBe(false);
    expect(overflowsLine("妈妈生日", width)).toBe(true);
  });
});

describe("当天小卡片", () => {
  const bounds = { width: 390, top: 120, bottom: 758 };
  it("26 号那一格与画板位置一致", () => {
    expect(popoverBox({ x: 289, y: 560 }, bounds)).toMatchObject({ left: 134, top: 396 });
  });
  it("四角都收在月历和底栏之间", () => {
    const box = popoverBox({ x: 53, y: 170 }, bounds);
    expect(box).toEqual({ left: 26, top: 120 });
    expect(originFor({ left: 31, top: 120, width: 44, height: 100 }, { ...box, ...POPOVER }))
      .toBe("27px 50px");
    expect(popoverBox({ x: 337, y: 700 }, bounds)).toMatchObject({ left: 134, top: 396 });
  });
});
