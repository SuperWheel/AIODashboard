import { act, Profiler, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import * as motionRoot from "./MotionRoot";
import type { DragOptions } from "./useDrag";
import { SwipePager } from "./SwipePager";

let drag: DragOptions;
vi.mock("./useDrag", () => ({ useDrag(options: DragOptions) { drag = options; } }));

// Node 门禁没有 DOM。只替身宿主节点，挂载、调和和提交走真实 ReactDOM。
class Host extends EventTarget {
  nodeType = 1;
  tagName = "DIV";
  ownerDocument = document;
  style: Record<string, string> = {};
  children: Host[] = [];
  attributes = new Map<string, string>();
  isConnected = true;
  width = vi.fn(() => 300);
  get offsetWidth() { return this.width(); }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  appendChild(child: Host) { this.children.push(child); }
  removeChild(child: Host) { this.children.splice(this.children.indexOf(child), 1); }
  animate = vi.fn((frames: Keyframe[]) => {
    let finish!: () => void;
    const finished = new Promise<void>(resolve => { finish = resolve; });
    return { frames, currentTime: 0, finished, finish, cancel: vi.fn() };
  });
}

let unmount: () => void;
afterEach(() => {
  act(() => unmount?.());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(initial = 1, scroller?: HTMLElement, heights?: number[]) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", { HTMLIFrameElement: class {} });
  vi.stubGlobal("document", Object.assign(new EventTarget(), { createElement: () => new Host() }));
  let resize!: (entries: unknown[]) => void;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: typeof resize) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  const container = new Host();
  const root = createRoot(container as unknown as HTMLElement);
  unmount = () => root.unmount();
  const commits = vi.fn();
  const mounts = vi.fn();
  const change = vi.fn();
  const settled = vi.fn();
  function Report({ id }: { id: number }) {
    useEffect(() => { mounts(id); }, [id]);
    return <div />;
  }
  function App() {
    const [index, setIndex] = useState(initial);
    function select(next: number) {
      change(next);
      setIndex(next);
    }
    return (
      <Profiler id="pager" onRender={commits}>
        <SwipePager pageKey={index} scrollRef={scroller && { current: scroller }} pages={[0, 1, 2, 3].map(key => ({ key, node: <Report id={key} /> }))}
          onPrev={() => select(index - 1)} onNext={() => select(index + 1)} onSettled={settled} />
      </Profiler>
    );
  }
  act(() => root.render(<App />));
  const [track, shield] = container.children[0].children;
  const measure = (width: number) => resize(track.children.map((target, i) => ({
    target, borderBoxSize: [{ inlineSize: width, blockSize: heights?.[i] ?? 600 + i * 50 }],
  })));
  measure(300);
  const start = () => act(() => drag.onStart!({} as PointerEvent));
  const move = (offset: number) => act(() => drag.onMove!({ offset, delta: 0, velocity: 0, event: {} as PointerEvent }));
  const end = (velocity = 0, cancelled = false) => act(() => drag.onEnd!({ offset: 0, velocity, cancelled }));
  return { track, shield, measure, start, move, end, mounts, commits, change, settled };
}

it("跟手只改 transform，不提交 React 更新、接管和松手不读宽，落稳后再交接读屏和高度", async () => {
  const { track, shield, start, move, end, mounts, commits } = setup();
  const original = [...track.children];
  expect(mounts).toHaveBeenCalledTimes(4);
  commits.mockClear();
  const slots = original.map(node => ({ ...node.style }));
  expect(drag.dragClass).toBe(false);
  track.width.mockClear();
  start();
  for (let x = -10; x >= -210; x -= 10) move(x);
  expect(track.style.transform).toContain("-70%");
  expect(commits).not.toHaveBeenCalled();
  expect(track.width).not.toHaveBeenCalled();
  end();
  expect(track.width).not.toHaveBeenCalled();
  expect(shield.style.pointerEvents).toBe("auto");
  expect(track.style.height).toBe("650px");
  original.forEach((node, i) => {
    expect(node.attributes.has("inert")).toBe(i !== 1);
    expect(node.attributes.has("aria-hidden")).toBe(i !== 1);
    expect(node.style).toEqual(slots[i]);
  });
  await act(async () => track.animate.mock.results[0].value.finish());
  expect(shield.style.pointerEvents).toBe("none");
  expect(track.style.height).toBe("700px");
  expect(mounts).toHaveBeenCalledTimes(4);
  original.forEach((node, i) => {
    expect(track.children[i]).toBe(node);
    expect(node.style.position).toBe(slots[i].position);
    expect(node.attributes.has("inert")).toBe(i !== 2);
    expect(node.attributes.has("aria-hidden")).toBe(i !== 2);
  });
  expect(track.animate).toHaveBeenCalledOnce();
});

it.each([[0, 1], [3, -1]])("第 %i 项向外甩也不越界，取消时回原页", (index, sign) => {
  const { start, move, end, change, track } = setup(index);
  start();
  move(sign * 600);
  end(sign * 3000);
  expect(track.animate).toHaveBeenCalledOnce();
  start();
  move(-sign * 260);
  end(-sign * 1000, true);
  expect(change).not.toHaveBeenCalled();
});

it("松手中途接管续滑，旧动画结束不能提前恢复预读", async () => {
  const { start, move, end, change, track, shield, settled } = setup();
  start();
  move(-210);
  end();
  const first = track.animate.mock.results[0].value;
  first.currentTime = 100;
  start();
  expect(first.cancel).toHaveBeenCalledOnce();
  move(-220);
  end();
  expect(change.mock.calls).toEqual([[2], [3]]);
  await act(async () => first.finish());
  expect(settled).not.toHaveBeenCalled();
  expect(shield.style.pointerEvents).toBe("auto");
  expect(track.children[1].attributes.has("inert")).toBe(false);
  await act(async () => track.animate.mock.results[1].value.finish());
  expect(settled).toHaveBeenCalledOnce();
  expect(shield.style.pointerEvents).toBe("none");
  expect(track.children[3].attributes.has("inert")).toBe(false);
  expect(track.style.transform).toContain("-200%");
});

it("转屏后用观察到的新宽度，回弹中途接管保持拦截", async () => {
  const { track, shield, measure, start, move, end, change } = setup();
  measure(500);
  start();
  move(-200);
  expect(track.style.transform).toContain("-40%");
  end();
  expect(change).not.toHaveBeenCalled();
  start();
  expect(shield.style.pointerEvents).toBe("auto");
  move(100);
  end(0, true);
  await act(async () => track.animate.mock.results[1].value.finish());
  expect(shield.style.pointerEvents).toBe("none");
});

function shortPage(top = 500, difference = 39) {
  const read = vi.fn(() => top);
  const write = vi.fn((next: number) => { top = next; });
  const scroller = Object.defineProperties(new EventTarget(), {
    scrollTop: { get: read, set: write },
    scrollHeight: { value: 1414 },
    clientHeight: { value: 914 },
  }) as HTMLElement;
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { frames.set(++id, fn); return id; });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
  let time = 0;
  function advance(count: number) {
    for (let i = 0; i < count; i++) {
      time += 16;
      const batch = [...frames.values()];
      frames.clear();
      batch.forEach(fn => fn(time));
    }
  }
  const pager = setup(1, scroller, [800, 1000, 1000 - difference, 900]);
  pager.start();
  pager.move(-210);
  pager.end();
  return { ...pager, scroller, read, write, advance, frames };
}

it.each([39, 434])("底部翻到矮 %i px 的页面，先平滑回收超出的滚动量，最后一次收高", async difference => {
  const { track, read, write, advance, scroller } = shortPage(500, difference);
  expect(read).not.toHaveBeenCalled();
  advance(4);
  expect(scroller.scrollTop).toBeLessThan(500);
  expect(scroller.scrollTop).toBeGreaterThan(500 - difference);
  expect(track.style.height).toBe("1000px");
  await act(async () => track.animate.mock.results[0].value.finish());
  expect(track.style.height).toBe("1000px");
  advance(40);
  const samples = write.mock.calls.map(([v]) => v);
  expect(samples.length).toBeGreaterThan(3);
  expect(samples).toEqual([...samples].sort((a, b) => b - a));
  expect(scroller.scrollTop).toBe(500 - difference);
  expect(track.style.height).toBe(1000 - difference + "px");
});

it("没越过新上限时不写滚动位置", async () => {
  const { track, advance, write, frames } = shortPage(200);
  advance(1);
  expect(frames.size).toBe(0);
  await act(async () => track.animate.mock.results[0].value.finish());
  expect(write).not.toHaveBeenCalled();
  expect(track.style.height).toBe("961px");
});

it("反向接管立即停止旧页回收，旧动画结束不会再改高度", async () => {
  const { track, start, move, end, advance, scroller } = shortPage();
  advance(4);
  const stopped = scroller.scrollTop;
  expect(stopped).toBeLessThan(500);
  start();
  move(210);
  end();
  advance(40);
  await act(async () => { for (const result of track.animate.mock.results) result.value.finish(); });
  expect(scroller.scrollTop).toBe(stopped);
  expect(track.style.height).toBe("1000px");
});

it("用户接手竖滚后不抢回滚动位置", async () => {
  const { track, advance, scroller, write } = shortPage();
  advance(4);
  scroller.dispatchEvent(new Event("touchstart"));
  scroller.scrollTop = 475;
  write.mockClear();
  await act(async () => track.animate.mock.results[0].value.finish());
  advance(12);
  expect(write).not.toHaveBeenCalled();
  expect(track.style.height).toBe("1000px");
  scroller.scrollTop = 350;
  scroller.dispatchEvent(new Event("touchend"));
  advance(40);
  expect(scroller.scrollTop).toBe(350);
  expect(track.style.height).toBe("961px");
});

it("纵向先到位后又竖滚，不在横滑结束时夹回上限，松手后继续回收", async () => {
  const { advance, track, scroller, write } = shortPage();
  advance(30);
  expect(scroller.scrollTop).toBe(461);
  expect(track.style.height).toBe("1000px");
  scroller.dispatchEvent(new Event("touchstart"));
  scroller.scrollTop = 491;
  await act(async () => track.animate.mock.results[0].value.finish());
  expect(track.style.height).toBe("1000px");
  scroller.dispatchEvent(new Event("touchend"));
  advance(1);
  scroller.scrollTop = 482;
  write.mockClear();
  advance(4);
  expect(write).not.toHaveBeenCalled();
  advance(30);
  expect(scroller.scrollTop).toBe(461);
  expect(track.style.height).toBe("961px");
});

it("翻到长页不读取滚动位置、不启动纵向动画", async () => {
  const { track, read, frames } = shortPage(500, -50);
  expect(frames.size).toBe(0);
  await act(async () => track.animate.mock.results[0].value.finish());
  expect(read).not.toHaveBeenCalled();
  expect(track.style.height).toBe("1050px");
  expect(frames.size).toBe(0);
});

it("减少动态效果时直接按目标页收高", () => {
  vi.spyOn(motionRoot, "useReducedMotion").mockReturnValue(true);
  const { track, frames, read } = shortPage();
  expect(track.style.height).toBe("961px");
  expect(read).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
});
