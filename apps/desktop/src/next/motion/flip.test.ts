import { describe, expect, it } from "vitest";
import { flipOffsets, retainExits } from "./flip";

const row = (key: string) => ({ key, child: key });

describe("列表过渡", () => {
  it("连续退场保留槽位和内容，重现时不重复", () => {
    const next = retainExits(["a", "b", "c", "d"].map(row), ["a", "d"].map(row));
    expect(next).toEqual([row("a"), { ...row("b"), leaving: true }, { ...row("c"), leaving: true }, row("d")]);
    expect(retainExits(next, [{ key: "b", child: "新版" }, row("a"), row("d")]))
      .toEqual([{ key: "b", child: "新版" }, row("a"), { ...row("c"), leaving: true }, row("d")]);
  });

  it("同帧头插尾删保持旧行顺序", () => {
    const rows = retainExits(["a", "b", "c"].map(row), ["d", "a", "b"].map(row));
    expect(rows).toEqual([row("d"), row("a"), row("b"), { ...row("c"), leaving: true }]);
  });

  it("不同高度按当前尺寸还原相对位置", () => {
    const sizes = new Map([["a", 74], ["b", 83], ["c", 50]]);
    const moved = flipOffsets(["a", "b", "c"], ["b", "c", "a"], sizes);
    expect([...moved.values()]).toEqual([-133, 74, 74]);
  });

  it("变高、插入和已消失的行不造成额外平移", () => {
    const sizes = new Map([["a", 124.5], ["new", 82], ["c", 75]]);
    const moved = flipOffsets(["a", "b", "c"], ["a", "new", "c"], sizes);
    expect(moved.get("a")).toBe(0);
    expect(moved.get("c")).toBe(0);
    expect(moved.has("new")).toBe(false);
  });
});
