import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindEdgeFade, createPin, PinHeader, PinPart } from "./PinHeader";
import { EDGE_FADE_FRAMES, EDGE_FADE_RANGE, pinFrames, pinInert, pinProgress, pinRange, pinTime } from "./pin";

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

describe("置顶后内容变短", () => {
  afterEach(() => vi.unstubAllGlobals());

  function header({ animate = true } = {}) {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    let run = () => {};
    const source = {
      scrollTop: 0, scrollHeight: 1000, clientHeight: 500, toggleAttribute: vi.fn(),
      addEventListener: (_: string, listener: () => void) => { run = listener; },
      removeEventListener: () => {},
    };
    const pin = createPin();
    const part = (swap?: "in" | "out") => {
      const animations: { currentTime: number | null; pause(): void; cancel: ReturnType<typeof vi.fn> }[] = [];
      const el = {
        inert: false,
        toggleAttribute: (_: string, on: boolean) => { el.inert = on; },
        animate: animate ? () => {
          const animation = { currentTime: null, pause() {}, cancel: vi.fn() };
          animations.push(animation);
          return animation;
        } : undefined,
      };
      pin.add({ el: el as unknown as HTMLElement, frames: [{ opacity: 0 }, { opacity: 1 }], start: 0, end: 1, swap });
      return { el, animations };
    };
    const parts = { glass: part(), title: part("out"), small: part("in") };
    pin.connect(source as unknown as Element);
    const scroll = (top: number) => {
      source.scrollTop = top;
      run();
    };
    /** 清单变短，浏览器把滚动位置收回 0 */
    const shrink = () => {
      source.scrollHeight = 500;
      scroll(0);
    };
    const inert = () => [parts.glass, parts.title, parts.small].map(({ el }) => el.inert);
    return { parts, scroll, shrink, inert };
  }

  it("页头每一块都重新开始，点击和焦点交还大标题", () => {
    vi.stubGlobal("ScrollTimeline", class {});
    const { parts, scroll, shrink, inert } = header();
    scroll(100);
    expect(inert()).toEqual([false, true, false]);
    shrink();
    for (const { animations } of Object.values(parts)) {
      expect(animations).toHaveLength(2);
      expect(animations[0].cancel).toHaveBeenCalledTimes(1);
      expect(animations[1].cancel).not.toHaveBeenCalled();
    }
    expect(inert()).toEqual([false, false, true]);
  });

  it("没有 ScrollTimeline 时把暂停动画拨回起点，不重新开始", () => {
    vi.stubGlobal("ScrollTimeline", undefined);
    const { parts, scroll, shrink, inert } = header();
    scroll(100);
    expect(parts.glass.animations[0].currentTime).toBe(1000);
    shrink();
    for (const { animations } of Object.values(parts)) {
      expect(animations).toHaveLength(1);
      expect(animations[0].currentTime).toBe(0);
    }
    expect(inert()).toEqual([false, false, true]);
  });

  it("元素不支持 animate 时不报错，inert 照样归位", () => {
    vi.stubGlobal("ScrollTimeline", class {});
    const { scroll, shrink, inert } = header({ animate: false });
    scroll(100);
    shrink();
    expect(inert()).toEqual([false, false, true]);
  });
});

describe("滚动区顶边淡出", () => {
  afterEach(() => vi.unstubAllGlobals());

  function scroller() {
    const animation = { currentTime: null as number | null, pause: vi.fn(), cancel: vi.fn() };
    const listeners = new Set<() => void>();
    const el = {
      scrollTop: 0,
      scrollHeight: 1000,
      clientHeight: 500,
      animate: vi.fn((_frames: Keyframe[], _options: object) => animation),
      toggleAttribute: vi.fn(),
      addEventListener: (_: string, run: () => void) => listeners.add(run),
      removeEventListener: (_: string, run: () => void) => listeners.delete(run),
    };
    const scroll = (top: number) => {
      el.scrollTop = top;
      listeners.forEach(run => run());
      return animation.currentTime;
    };
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    return { el, animation, listeners, scroll, bind: () => bindEdgeFade(el as unknown as HTMLElement) };
  }

  it("顶部不淡，24px 时到最强，之后不再变", () => {
    expect([-8, 0, 12, 24, 100].map(y => pinTime(pinProgress(y), ...EDGE_FADE_RANGE))).toEqual([0, 0, 500, 1000, 1000]);
    expect(pinRange(...EDGE_FADE_RANGE)).toEqual({ rangeStart: "0px", rangeEnd: "24px" });
  });

  it("有 ScrollTimeline 时交给时间线，区间是前 24px", () => {
    const { el, bind } = scroller();
    const sources: unknown[] = [];
    vi.stubGlobal("ScrollTimeline", class { constructor(options: { source: unknown }) { sources.push(options.source); } });
    bind();
    expect(sources).toEqual([el]);
    expect(el.animate).toHaveBeenCalledTimes(1);
    expect(el.animate.mock.calls[0][0]).toBe(EDGE_FADE_FRAMES);
    expect(el.animate.mock.calls[0][1]).toMatchObject({ fill: "both", rangeStart: "0px", rangeEnd: "24px" });
  });

  it("内容变短到不能滚动时重新开始，淡出不会停在原来的强度", () => {
    const { el, animation, scroll, bind } = scroller();
    vi.stubGlobal("ScrollTimeline", class {});
    bind();
    scroll(100);
    scroll(0);
    expect(el.animate).toHaveBeenCalledTimes(1);
    scroll(100);
    el.scrollHeight = 500;
    scroll(0);
    expect(animation.cancel).toHaveBeenCalledTimes(1);
    expect(el.animate).toHaveBeenCalledTimes(2);
  });

  it("没有 ScrollTimeline 时跟着滚动事件走，回到顶部复位，卸载后不再监听", () => {
    vi.stubGlobal("ScrollTimeline", undefined);
    const { el, animation, listeners, scroll, bind } = scroller();
    const unbind = bind();
    expect(animation.pause).toHaveBeenCalled();
    expect(animation.currentTime).toBe(0);
    expect([12, 100, 0].map(scroll)).toEqual([500, 1000, 0]);
    // 整月视图给清单加的 inert 不能被这里去掉
    expect(el.toggleAttribute).not.toHaveBeenCalled();
    unbind();
    expect(animation.cancel).toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });
});
