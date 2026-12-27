import { expect, it } from "vitest";
import { edgeScroll, hoverIndex, moveItem, slotRect } from "./sortable";

const size = { columns: 2, width: 168, height: 132, gap: 10 };
const slots = Array.from({ length: 5 }, (_, i) => slotRect(i, size));

it("槽位按行排布，末行可缺项", () => {
  expect(slots[3]).toEqual({ x: 178, y: 142, width: 168, height: 132 });
  expect(hoverIndex({ x: 250, y: 340 }, slots, 4)).toBe(4);
});

it("中心进入新格才让位，在边界来回移动不抖动", () => {
  for (const x of [166, 172, 180]) {
    expect(hoverIndex({ x, y: 80 }, slots, 0)).toBe(0);
    expect(hoverIndex({ x, y: 80 }, slots, 1)).toBe(1);
  }
  expect(hoverIndex({ x: 197, y: 80 }, slots, 0)).toBe(1);
  expect(hoverIndex({ x: 50, y: 200 }, slots, 1)).toBe(2);
});

it("前后挪动保持其余相对顺序，不修改输入", () => {
  const ids = Object.freeze(["a", "b", "c", "d"]);
  expect(moveItem(ids, 3, 1)).toEqual(["a", "d", "b", "c"]);
  expect(moveItem(ids, 0, 3)).toEqual(["b", "c", "d", "a"]);
  expect(moveItem(ids, -1, 3)).toEqual(ids);
  expect(moveItem(ids, 0, 4)).toEqual(ids);
});

it("边缘滚动按接近程度加速，离开视口后限速", () => {
  expect(edgeScroll(70, 0, 300)).toBe(0);
  expect(edgeScroll(10, 0, 300)).toBeLessThan(edgeScroll(40, 0, 300));
  expect(edgeScroll(300, 0, 300)).toBe(-edgeScroll(-50, 0, 300));
});
