import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Card, PlainRow } from "./Card";
import { StatsTip } from "./Popover";
import { Playback } from "./playback";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

it("趋势和纪录只滚动统计值，保留日期及单位", () => {
  const html = renderToStaticMarkup(
    <Playback.Provider value="year:2026">
      <Card title="按时完成率" note="比 1 月高 14 个点">
        <ul><PlainRow label="完成最多的一天" value="8月4日 · 7 件" tone="record" /></ul>
      </Card>
    </Playback.Provider>,
  );
  expect(html.match(/class="mo-count-final">\d+/g)).toEqual([
    'class="mo-count-final">14', 'class="mo-count-final">7',
  ]);
  const text = html.replace(/<[^>]+>/g, "");
  expect(text).toContain("比 1 月高 14 个点");
  expect(text).toContain("8月4日 · 7 件");
});

it("统计小窗共用一个非模态弹层，尖角随定位翻转", () => {
  const selected = {
    chart: "bands",
    id: "2026-12-26 morning",
    label: "周六上午完成的 2 件",
    content: "周六 · 上午",
    anchor: { left: 178, top: 2, width: 34, height: 30 },
    bounds: { left: 138, top: 2, width: 312, height: 145 },
    width: 196,
    roomy: true,
  };
  const html = renderToStaticMarkup(<StatsTip selected={selected} onSelect={() => {}} />);
  expect(html.match(/role="dialog"/g)).toHaveLength(1);
  expect(html).not.toContain("aria-modal");
  expect(html).toContain(selected.label);
  expect(html).toContain("group-data-[placement=top]:-bottom-");
  expect(html).toContain("group-data-[placement=bottom]:-top-");
  expect(renderToStaticMarkup(<StatsTip selected={null} onSelect={() => {}} />)).toBe("");
});
