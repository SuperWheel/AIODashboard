import { describe, expect, it } from "vitest";
import { arrange, dropHint, homeIds, moveTo, togglePick } from "./arrange";
import { demoDays, DEMO_TODAY } from "./demo/source";

const ids = (order: string[]) =>
  arrange({ days: demoDays(), order, home_picks: null }, DEMO_TODAY).map((v) => v.day.id);

describe("顺序", () => {
  it("没排过时按离今天的远近", () => {
    expect(ids([])).toEqual(["together", "mom", "spring", "dad", "defense", "grandma", "job", "cpa"]);
  });

  it("排过之后听用户的，新建的接在最后，删掉的忽略", () => {
    expect(ids(["cpa", "gone", "mom", "job", "together", "spring", "dad"])).toEqual([
      "cpa", "mom", "job", "together", "spring", "dad", "defense", "grandma",
    ]);
  });

  it("往前和往后移动都落在指定的位置", () => {
    expect(moveTo(["a", "b", "c", "d"], "d", 1)).toEqual(["a", "d", "b", "c"]);
    expect(moveTo(["a", "b", "c", "d"], "a", 2)).toEqual(["b", "c", "a", "d"]);
  });
});

describe("首页显示哪几张", () => {
  const all = ["a", "b", "c", "d"];
  const none = new Set<string>();

  it("没选过取前 3 张", () => expect(homeIds(all, null, none)).toEqual(["a", "b", "c"]));
  it("没选过时跳过已经过去的，选过的不跳", () => {
    expect(homeIds(all, null, new Set(["a"]))).toEqual(["b", "c", "d"]);
    expect(homeIds(all, ["a"], new Set(["a"]))).toEqual(["a"]);
  });
  it("选过以所选为准", () => expect(homeIds(all, ["d", "a"], none)).toEqual(["d", "a"]));
  it("选中的都被删掉后回到前 3 张", () => expect(homeIds(all, ["gone"], none)).toEqual(["a", "b", "c"]));
});

describe("点选首页卡片", () => {
  it("按点的先后编号，取消后面的补上", () => {
    expect(togglePick(["a", "b"], "c")).toEqual(["a", "b", "c"]);
    expect(togglePick(["a", "b", "c"], "a")).toEqual(["b", "c"]);
  });

  it("选满 5 张后再点新的不会加进去，但还能取消", () => {
    const five = ["a", "b", "c", "d", "e"];
    expect(togglePick(five, "f")).toBe("full");
    expect(togglePick(five, "e")).toEqual(["a", "b", "c", "d"]);
  });
});

it("拖动时说明会放到第几个、是不是首页那几张", () => {
  const order = ["a", "b", "c", "d"];
  expect(dropHint(1, "d", order, null, new Set())).toBe("松手放到第 2 个，它会成为首页的第 2 张。");
  expect(dropHint(3, "a", order, null, new Set())).toBe("松手放到第 4 个。");
  // 手动选过之后，拖动不影响首页
  expect(dropHint(0, "d", order, ["b"], new Set())).toBe("松手放到第 1 个。");
});

it("拖动预览的首页角标和提示都跳过已过期卡片，手动选择时保留原名次", () => {
  const order = ["a", "b", "c", "d", "e"];
  const past = new Set(["a"]);
  const shown = moveTo(order, "e", 2);
  expect(homeIds(shown, null, past)).toEqual(["b", "e", "c"]);
  expect(dropHint(2, "e", order, null, past)).toBe("松手放到第 3 个，它会成为首页的第 2 张。");
  const picks = ["e", "a"];
  expect(homeIds(shown, picks, past)).toEqual(picks);
  expect(dropHint(2, "e", order, picks, past)).toBe("松手放到第 3 个，它会成为首页的第 1 张。");
  expect(order).toEqual(["a", "b", "c", "d", "e"]);
});
