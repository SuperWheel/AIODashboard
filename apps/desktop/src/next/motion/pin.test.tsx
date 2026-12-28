import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PinHeader, PinPart } from "./PinHeader";
import { pinFrames, pinInert, pinProgress, pinRange, pinTime } from "./pin";

describe("页头跟手置顶", () => {
  it("前 64px 线性收起，下拉回弹和继续上滑都停在端点", () => {
    expect([-12, 0, 32, 64, 200].map(pinProgress)).toEqual([0, 0, 0.5, 1, 1]);
  });

  it("区间按滚动距离换成像素，保留小数", () => {
    expect(pinRange()).toEqual({ rangeStart: "0px", rangeEnd: "64px" });
    expect(pinRange(0.1, 0.75)).toEqual({ rangeStart: "6.4px", rangeEnd: "48px" });
  });

  it("两端独立补齐，单轴缩放覆盖统一缩放", () => {
    expect(pinFrames({ x: 8, opacity: 0 }, { y: -20, scale: 0.8, scaleX: 1 })).toEqual([
      { transform: "translate(8px, 0px) scale(1, 1)", opacity: 0 },
      { transform: "translate(0px, -20px) scale(1, 0.8)", opacity: 1 },
    ]);
    expect(pinFrames(undefined, { scaleY: 0 })).toEqual([
      { transform: "none", opacity: 1 },
      { transform: "translate(0px, 0px) scale(1, 0)", opacity: 1 },
    ]);
  });

  it("暂停动画在区间外保持端点，反向滚动沿原路退回", () => {
    expect(pinTime(pinProgress(32))).toBe(500);
    const times = [0, 16, 24, 48, 80, 24, -10].map(y => pinTime(pinProgress(y), 0.25, 0.75));
    expect(times).toEqual([0, 0, 250, 1000, 1000, 250, 0]);
  });

  it("到 32px 当下交接点击和焦点，退回时反过来", () => {
    const values = [0, 31.9, 32, 64, 31].map(pinProgress);
    expect(values.map(value => pinInert("in", value))).toEqual([true, true, false, false, true]);
    expect(values.map(value => pinInert("out", value))).toEqual([false, false, true, true, false]);
  });

  it("首帧即为起点，淡入块透明且 inert，让位块仍可用", () => {
    const html = renderToStaticMarkup(
      <PinHeader className="page" aria-label="待办">
        <PinPart id="out" swap="out" to={{ opacity: 0 }}>大标题</PinPart>
        <PinPart from={{ y: -8 }} origin="center">
          <PinPart as="span" id="in" swap="in" from={{ opacity: 0 }} range={[0.5, 1]}>小标题</PinPart>
        </PinPart>
      </PinHeader>,
    );
    expect(html).toContain('<header aria-label="待办" class="mo-pin-header page">');
    const incoming = html.match(/<span [^>]*id="in"[^>]*>/)?.[0];
    const outgoing = html.match(/<div [^>]*id="out"[^>]*>/)?.[0];
    expect(incoming).toContain('inert=""');
    expect(incoming).toContain("opacity:0");
    expect(incoming).toContain("transform-origin:left center");
    expect(outgoing).toContain("opacity:1");
    expect(outgoing).not.toContain("inert");
    expect(html).toContain("transform-origin:center;transform:translate(0px, -8px) scale(1, 1)");
  });

  it("三层玻璃各自从透明开始，两行只移动外层", () => {
    const html = renderToStaticMarkup(<PinHeader rows={2} />);
    expect(html).toContain("transform:translateY(44px)");
    expect(html).toContain("transition:transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)");
    expect(html.match(/aria-hidden="true" class="mo-pin-layer mo-pin-[abc]" style="opacity:0"/g)).toHaveLength(3);
  });
});
