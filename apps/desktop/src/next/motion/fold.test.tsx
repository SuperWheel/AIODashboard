import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { countHidden, foldHeight, FoldMore, FoldTall, steadyRoom } from "./FoldMore";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

describe("按高度折叠", () => {
  it("超过可见区域一半才收，连胶囊一起不超过一半", () => {
    expect(foldHeight(344, 688)).toBeNull();
    // 344 减去胶囊多占的 12，加上顶上 10 的点击余量
    expect(foldHeight(345, 688)).toBe(342);
    expect(foldHeight(5000, 688)).toBe(342);
    expect(foldHeight(300, 688, 0.4)).toBe(273);
  });

  it("还没量到或太矮时不收", () => {
    expect(foldHeight(500, 0)).toBeNull();
    expect(foldHeight(500, 120)).toBeNull();
  });

  it("键盘弹出变矮时不变，变高和转屏时跟着变", () => {
    const start = steadyRoom({ width: 0, height: 0 }, 390, 400);
    expect(start.height).toBe(400);
    const closed = steadyRoom(start, 390, 688);
    expect(closed.height).toBe(688);
    expect(steadyRoom(closed, 390, 400).height).toBe(688);
    expect(steadyRoom(closed, 844, 250).height).toBe(250);
  });

  it("底边落在渐隐中段以下的算藏起来，半露的也算", () => {
    expect(countHidden([58, 200, 306, 307, 400, 900], 342)).toBe(3);
    expect(countHidden([], 342)).toBe(0);
  });

  it("没超过时没有胶囊，内容照常", () => {
    const html = renderToStaticMarkup(<FoldTall expanded={false} onToggle={() => {}}><p>甲</p></FoldTall>);
    expect(html).toContain("<p>甲</p>");
    expect(html).not.toMatch(/<button|inert|aria-hidden/);
  });
});

describe("按行数折叠", () => {
  const more = (expanded: boolean, hiddenCount = 2) =>
    renderToStaticMarkup(<FoldMore expanded={expanded} onToggle={() => {}} hiddenCount={hiddenCount}><p>乙</p></FoldMore>);

  it("收起时整块点不到，展开后恢复；没有多余的行时只剩内容", () => {
    expect(more(false)).toMatch(/inert="" aria-hidden="true".*乙.*aria-expanded="false".*展示更多.*>2</);
    expect(more(true)).toContain('aria-expanded="true"');
    expect(more(true)).not.toContain("inert");
    expect(more(false, 0)).toBe('<div class=""><p>乙</p></div>');
  });
});
