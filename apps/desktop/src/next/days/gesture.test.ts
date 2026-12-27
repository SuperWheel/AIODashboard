import { describe, expect, it } from "vitest";
import {
  edgeScroll, movedTooFar, opensAll, PULL_THRESHOLD, pullOffset, slotAt, slotOrigin, trackPull,
  type PullAnchor, type PullSample,
} from "./gesture";

function swipe(samples: Partial<PullSample>[]) {
  let anchor: PullAnchor = null;
  let pull = 0;
  for (const s of samples) {
    ({ anchor, pull } = trackPull(anchor, { x: 0, y: 0, scrollLeft: 242, maxScroll: 242, ...s }));
  }
  return pull;
}

describe("继续拉", () => {
  it("还没滚到最右边时，手指移动多远都不算", () => {
    expect(swipe([{ x: 300, scrollLeft: 0 }, { x: 80, scrollLeft: 220 }])).toBe(0);
  });

  it("从到头那一刻起算", () => {
    expect(swipe([{ x: 300, scrollLeft: 0 }, { x: 100 }, { x: 30 }])).toBe(70);
  });

  it("往回滑会清零，再拉要重新算", () => {
    expect(swipe([{ x: 200 }, { x: 120 }, { x: 260 }])).toBe(0);
    expect(swipe([{ x: 200 }, { x: 120 }, { x: 260 }, { x: 230 }])).toBe(30);
  });

  it("上下滚动页面时带出的横向位移不算", () => {
    expect(swipe([{ x: 200, y: 400 }, { x: 120, y: 200 }])).toBe(0);
  });

  it("过了阈值才进入", () => {
    expect(opensAll(PULL_THRESHOLD - 1)).toBe(false);
    expect(opensAll(PULL_THRESHOLD)).toBe(true);
  });

  it("跟手位移越拉越慢，有上限", () => {
    expect(pullOffset(0)).toBe(0);
    expect(pullOffset(-20)).toBe(0);
    expect(pullOffset(60) - pullOffset(0)).toBeGreaterThan(pullOffset(120) - pullOffset(60));
    expect(pullOffset(5000)).toBeLessThanOrEqual(64);
  });
});

describe("拖动排序", () => {
  const grid = { width: 346, columns: 2, rowHeight: 132, gap: 10, count: 7 };
  const centerOf = (i: number) => {
    const o = slotOrigin(i, grid);
    return { x: o.x + o.width / 2, y: o.y + 66 };
  };

  it("每一格的中心都落在自己那一格", () => {
    for (let i = 0; i < grid.count; i++) expect(slotAt(centerOf(i), grid)).toBe(i);
  });

  it("拖出边界取最近的格子，空着的末格归到最后一张", () => {
    expect(slotAt({ x: -50, y: -80 }, grid)).toBe(0);
    expect(slotAt({ x: 400, y: 9999 }, grid)).toBe(6);
  });

  it("手指没怎么动才算长按", () => {
    expect(movedTooFar(3, 4)).toBe(false);
    expect(movedTooFar(8, 8)).toBe(true);
  });

  it("靠近上下边缘时滚动，中间不滚", () => {
    expect(edgeScroll(400, 0, 844)).toBe(0);
    expect(edgeScroll(10, 0, 844)).toBeLessThan(0);
    expect(edgeScroll(840, 0, 844)).toBeGreaterThan(0);
    expect(edgeScroll(-500, 0, 844)).toBe(-10);
  });
});
