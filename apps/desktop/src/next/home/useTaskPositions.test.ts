import { expect, it } from "vitest";
import { beforeRegroup } from "./useTaskPositions";

const a = { id: "a", done: false };
const b = { id: "b", done: false };
const checked = { ...a, done: true };

it("跨过折叠线时原位更新勾选，再按新顺序排", () => {
  const next = [[b], [checked]];
  expect(beforeRegroup([[a], [b]], next)).toEqual([[checked], [b]]);
  expect(beforeRegroup(next, next)).toBe(next);
});

it("标签下最后一项完成和取消完成都能在原组画勾", () => {
  expect(beforeRegroup([[a], []], [[], [checked]])).toEqual([[checked], []]);
  expect(beforeRegroup([[], [checked]], [[a], []])).toEqual([[], [a]]);
});

it("轮询、同组换位、删除和切换筛选不保留旧位置", () => {
  const before = [[a, b], []];
  for (const next of [[[{ ...a }, { ...b }], []], [[b, checked], []], [[], [checked]], [[b], [a]]]) {
    expect(beforeRegroup(before, next)).toBe(next);
  }
});
