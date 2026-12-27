import { describe, expect, it } from "vitest";
import { cellScale, clampToBounds, originFor, placeNear, shouldDismiss } from "./overlay";

const bounds = { left: 100, top: 30, width: 390, height: 844 };
const button = { left: 422, top: 86, width: 46, height: 46 };
const menu = { width: 190, height: 160 };

describe("弹层定位", () => {
  it("居中的手机根节点有偏移，菜单与按钮右边缘对齐", () => {
    const pos = placeNear(button, menu, bounds, "bottom-end", 8);
    expect(pos).toEqual({ left: 278, top: 140, placement: "bottom-end" });
    expect(originFor(button, { ...pos, ...menu })).toBe("167px -31px");
    expect(originFor(null, bounds)).toBe("50% 50%");
  });

  it("不足时翻转，仍保留水平对齐方式和间距", () => {
    expect(placeNear(button, menu, bounds, "top-start", 4))
      .toEqual({ left: 300, top: 136, placement: "bottom-start" });
    expect(placeNear({ ...button, top: 820 }, menu, bounds, "bottom-end"))
      .toEqual({ left: 278, top: 652, placement: "top-end" });
  });

  it("恰好放下不翻转，两侧都不足时选择空间更大的一侧", () => {
    expect(placeNear({ ...button, top: 198 }, menu, bounds, "top").top).toBe(30);
    expect(placeNear(button, bounds, bounds, "top")).toEqual({ left: 100, top: 30, placement: "bottom" });
  });

  it("提示居中，超宽面板贴起点", () => {
    expect(placeNear({ ...button, left: 230, top: 310 }, menu, bounds, "top").left).toBe(158);
    expect(clampToBounds({ left: 700, top: 7 }, { width: 400, height: 3 }, bounds))
      .toEqual({ left: 100, top: 30 });
  });

  it.each([[100, 30, 100, 30], [450, 30, 260, 30], [100, 834, 100, 574], [450, 834, 260, 574]])(
    "从角落 (%i, %i) 展开日历卡片", (x, y, left, top) => {
      expect(placeNear({ left: x, top: y, width: 40, height: 40 }, { width: 230, height: 300 }, bounds, "center"))
        .toEqual({ left, top, placement: "center" });
    });

  it("分别限制横纵初始尺寸", () => {
    expect(cellScale({ width: 42, height: 120 }, { width: 230, height: 300 })).toEqual({ x: 0.3, y: 0.4 });
    expect(cellScale(button, { width: 0, height: 0 })).toEqual({ x: 1, y: 1 });
  });
});

it("面板根据投影距离与向下速度判断关闭，反向甩动能撤销", () => {
  expect(shouldDismiss(200, 0, 500)).toBe(false);
  expect(shouldDismiss(201, 0, 500)).toBe(true);
  expect(shouldDismiss(150, 300, 500)).toBe(true);
  expect(shouldDismiss(250, -400, 500)).toBe(false);
  expect(shouldDismiss(10, 900, 800)).toBe(false);
  expect(shouldDismiss(10, 901, 800)).toBe(true);
});
