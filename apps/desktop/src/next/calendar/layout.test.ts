import { describe, expect, it } from "vitest";
import { dragStage, stageHeights, stageLayout } from "../motion/calendarStage";
import { originFor } from "../motion/overlay";
import {
  CARD_RADIUS, FOOTER_HEIGHT, fullGrid, gridRange, isFullSettled, legendHasSystem, monthMorph, numberLift, overflowsLine, POPOVER, popoverBox,
  ROW_HEIGHT, specialLineWidth, visibleLines, workLevel,
} from "./layout";

describe("卡片几何", () => {
  // 390×844：卡片顶边 120，底栏上沿 758
  const sizes = {
    weekIndex: 3, rowHeight: ROW_HEIGHT, monthHeight: ROW_HEIGHT * 5,
    chromeHeight: 31 + FOOTER_HEIGHT + 9, fullHeight: fullGrid(5, 638).fullHeight,
  };

  it("三档高度与画板一致", () => {
    expect(stageHeights(sizes)).toEqual([110, 302, 666]);
    expect(stageHeights({ ...sizes, monthHeight: 4 * ROW_HEIGHT })[1]).toBe(254);
    expect(fullGrid(6, 200).fullHeight).toBe(379);
  });
  it("吸附范围内高度与进度互相对应，两端有阻尼", () => {
    expect([110, 206, 302, 484, 666].map(h => dragStage(h, sizes, 1)))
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
    expect(full.fullHeight - CARD_RADIUS).toBe(638);
    expect(full.height).toBe(581);
    expect(full.row).toBeCloseTo(114.6);
    expect(full.row * 5 + 8).toBeCloseTo(full.height);
    expect(fullGrid(6, 638).row).toBeCloseTo(571 / 6);
  });
});

describe("月历展开", () => {
  it("手指拉到 1.98 即出场，越过 2 不闪，往回收到阈值以下才退场", () => {
    expect([0, 1, 1.5, 1.9799, 1.98, 2.06, 2, 1.98, 1.97, 1.99].map(isFullSettled))
      .toEqual([false, false, false, false, true, true, true, true, false, true]);
  });

  it("从圆点和数字一起居中的真实位置移到行顶，回弹时保持端点形状", () => {
    const lifts = [numberLift(false, false), numberLift(true, false), numberLift(false, true), numberLift(true, true)];
    const centers = (p: number) => {
      const m = monthMorph(p);
      return lifts.map(lift => m["--cal-badge-top"] + m["--cal-badge-height"] / 2 - lift * (1 - m["--cal-t"]));
    };
    expect(centers(1)).toEqual([23, 19, 18.5, 18.5]);
    expect(centers(1.5)).toEqual([18, 16, 15.75, 15.75]);
    expect(centers(2)).toEqual([13, 13, 13, 13]);
    expect(monthMorph(0)).toEqual(monthMorph(1));
    expect(monthMorph(2.1)).toEqual(monthMorph(2));
    expect(monthMorph(1)).toMatchObject({
      "--cal-badge-width": 38, "--cal-badge-height": 38, "--cal-radius": 12, "--cal-ring": 4,
      "--cal-zoom": 1, "--cal-heat": 1, "--cal-heat-opacity": 1, "--cal-dots": 1,
      "--cal-legend": 1, "--cal-foot-shift": 0, "--cal-extension": 0,
    });
    expect(monthMorph(2)).toMatchObject({
      "--cal-badge-width": 34, "--cal-badge-height": 26, "--cal-radius": 9, "--cal-ring": 0,
      "--cal-zoom": 16 / 15, "--cal-heat": 0.6, "--cal-heat-opacity": 0, "--cal-dots": 0,
      "--cal-legend": 0, "--cal-foot-shift": 5, "--cal-extension": 28,
    });
  });

  it("各段单调连续，倒拖经过同一位置的结果相同", () => {
    const frames = Array.from({ length: 101 }, (_, i) => monthMorph(1 + i / 100));
    for (let i = 100; i > 0; i--) {
      const frame = monthMorph(2 - (100 - i) / 100);
      for (const key of Object.keys(frame) as (keyof typeof frame)[]) {
        expect(frame[key]).toBeCloseTo(frames[i][key]);
        const range = frames[100][key] - frames[0][key];
        const step = (frame[key] - frames[i - 1][key]) / range;
        expect(step).toBeGreaterThanOrEqual(-1e-12);
        expect(step).toBeLessThanOrEqual(0.05 + 1e-12);
      }
    }
    expect(monthMorph(1.25)).toMatchObject({ "--cal-dots": 0, "--cal-legend": 0 });
    expect(monthMorph(1.15)["--cal-heat-opacity"]).toBe(1);
    expect(monthMorph(1.3)["--cal-heat-opacity"]).toBeCloseTo(0.5);
    expect(monthMorph(1.45)["--cal-heat-opacity"]).toBeCloseTo(0);
    expect(monthMorph(1.45)["--cal-heat"]).toBeCloseTo(0.6);
  });

  it.each([4, 5, 6])("%i 行月历的网格、页脚及伸出量始终合计为卡片高度", rows => {
    for (const space of [200, 460, 638, 800]) {
      const { month, growth, fullRow } = gridRange(rows, space);
      const full = fullGrid(rows, space);
      const sizes = { weekIndex: 0, rowHeight: 48, monthHeight: month, chromeHeight: 62, fullHeight: full.fullHeight };
      const { shown, more } = visibleLines(8, fullRow);
      const stack = (shown + Number(more > 0)) * 19 - 2;
      expect(30 + stack).toBeLessThanOrEqual(fullRow);
      for (let i = 0; i <= 100; i++) {
        const p = 1 + i / 100;
        const m = monthMorph(p);
        const height = month + growth * m["--cal-t"];
        const stride = (height - m["--cal-tail"] + 2) / rows;
        expect(stride).toBeCloseTo(48 + (full.row + 2 - 48) * i / 100);
        const footer = FOOTER_HEIGHT - m["--cal-foot-shift"];
        const card = 31 + height + footer + 9 + m["--cal-extension"];
        expect(card).toBeCloseTo(stageLayout(p, sizes).cardHeight);
        expect(m["--cal-extension"]).toBeCloseTo(28 * i / 100);
        if (isFullSettled(p)) expect(m["--cal-legend"]).toBe(0);
      }
    }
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

it("图例：显示的几天里有系统日程、右半边写得下才列", () => {
  const events = new Map([["2026-12-26", [1]]]);
  const week = ["2026-12-26", "2026-12-27"];
  expect(legendHasSystem(week, events, 436)).toBe(true);
  // 390 宽的手机，卡片 346，加上会压到手柄
  expect(legendHasSystem(week, events, 346)).toBe(false);
  expect(legendHasSystem(["2026-12-28"], events, 436)).toBe(false);
  expect(legendHasSystem(week, new Map(), 436)).toBe(false);
});
