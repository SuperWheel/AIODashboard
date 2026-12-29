import { describe, expect, it } from "vitest";
import type { ResultCard } from "./client";
import { groupResults, groupTitle } from "./groupResults";

const row = (title: string) => ({ title, text: null, url: null });
const list = (result_id: string, over: Partial<ResultCard> = {}): ResultCard =>
  ({ result_id, action: "todo.list", title: result_id, rows: [row(result_id)], more: 0, url: null, ...over });
const stats = (result_id: string, over: Partial<ResultCard> = {}) =>
  list(result_id, { action: "stats.show", headline: { value: "9", unit: "件已完成" }, ...over });
const ids = (results: ResultCard[]) => groupResults(results).map((g) => [g.kind, g.results.map((r) => r.result_id)]);

describe("结果分组", () => {
  it("统计一组，其余一组，按第一次出现的先后排", () => {
    expect(ids([list("a"), stats("b"), list("c"), stats("d")])).toEqual([["list", ["a", "c"]], ["stats", ["b", "d"]]]);
    expect(ids([stats("b"), list("a")])).toEqual([["stats", ["b"]], ["list", ["a"]]]);
    expect(ids([])).toEqual([]);
  });

  it("新结果只接在后面，已有的组和次序不变", () => {
    const before = [list("a"), stats("b")];
    expect(ids([...before, list("c")])).toEqual([["list", ["a", "c"]], ["stats", ["b"]]]);
  });

  it("看上去完全一样的只留第一次，编号和查询方式不同不算", () => {
    const same = { title: "今天", rows: [row("去体检")] };
    expect(ids([list("a", same), list("b", { ...same, action: "todo.search" }), list("c")])).toEqual([["list", ["a", "c"]]]);
  });

  it("行、没列出的条数、去处或大数字有一处不同就都留着", () => {
    const same = { title: "今天", rows: [row("去体检")] };
    expect(ids([
      list("a", same),
      list("b", { ...same, rows: [{ ...row("去体检"), text: "周六" }] }),
      list("c", { ...same, more: 2 }),
      list("d", { ...same, url: "aiolist://todo" }),
      list("e", { ...same, rows: [] }),
    ])).toEqual([["list", ["a", "b", "c", "d", "e"]]]);
    expect(ids([stats("a", same), stats("b", { ...same, headline: { value: "3", unit: "件已完成" } })])).toEqual([["stats", ["a", "b"]]]);
  });

  it("组标题写明几项", () => {
    expect(groupTitle([list("a"), list("b")])).toBe("查了 2 项");
    expect(groupTitle([stats("a"), stats("b"), stats("c")])).toBe("查了 3 项统计");
  });
});
