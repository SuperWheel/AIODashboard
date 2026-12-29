import { afterEach, expect, it, vi } from "vitest";
import app from "../NextApp.tsx?raw";
import { watchKeyboard } from "./keyboard";

afterEach(() => vi.unstubAllGlobals());

it("外壳只扣一次键盘高度，桌面和预览仍用完整动态视口", () => {
  const root = app.match(/<MotionRoot\s+data-next-shell[^>]*>/)?.[0];
  expect(root).toContain('height: "calc(100dvh - var(--aio-keyboard, 0px))"');
  expect(root).not.toContain("h-dvh");
  expect(app).toContain("useLayoutEffect(watchKeyboard, [])");
});

function setup(tag = "input") {
  let height = "";
  let frame = 0;
  const queue = new Map<number, () => void>();
  const shell = { getBoundingClientRect: () => ({ top: 0, bottom: 600 }) };
  const panel = {
    parentElement: shell,
    getBoundingClientRect: () => ({ top: 100, bottom: 540 }),
  };
  class Field {
    parentElement = panel;
    box = { top: 520, bottom: 560 };
    matches(selector: string) { return selector.split(", ").includes(tag); }
    isContentEditable = tag === "editable";
    closest = vi.fn((selector: string) => selector === "[data-next-shell]" ? shell : null);
    getBoundingClientRect() { return this.box; }
    scrollIntoView = vi.fn();
  }
  const field = new Field();
  vi.stubGlobal("HTMLElement", Field);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", {
    activeElement: field,
    documentElement: { style: { getPropertyValue: (key: string) => key === "--aio-keyboard" ? height : "" } },
  });
  vi.stubGlobal("getComputedStyle", () => ({ overflowY: "auto" }));
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => {
    queue.set(++frame, fn);
    return frame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => queue.delete(id));
  const stop = watchKeyboard();
  function resize(px: number) {
    height = px + "px";
    window.dispatchEvent(new Event("aiokeyboard"));
  }
  function paint() {
    const callbacks = Array.from(queue.values());
    queue.clear();
    callbacks.forEach(fn => fn());
  }
  return { field, resize, paint, stop };
}

it.each(["input", "textarea", "editable"])("键盘升起后下一帧将面板内被截住的 %s 滚到最近边缘", tag => {
  const { field, resize, paint, stop } = setup(tag);
  resize(220);
  resize(310.5);
  expect(field.scrollIntoView).not.toHaveBeenCalled();
  paint();
  expect(field.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
  stop();
});

it("已可见、键盘高度相同或收起、升起中途反向和卸载均不滚动", () => {
  const { field, resize, paint, stop } = setup();
  resize(300);
  field.box = { top: 500, bottom: 540 };
  paint();
  field.box = { top: 650, bottom: 690 };
  resize(300);
  paint();
  resize(200);
  paint();
  resize(300);
  resize(0);
  paint();
  resize(320);
  stop();
  paint();
  expect(field.scrollIntoView).not.toHaveBeenCalled();
});

it("只对外壳内的编辑控件滚动", () => {
  const { field, resize, paint, stop } = setup("button");
  resize(300);
  paint();
  expect(field.scrollIntoView).not.toHaveBeenCalled();
  field.isContentEditable = true;
  field.closest.mockReturnValue(null);
  resize(360);
  paint();
  expect(field.scrollIntoView).not.toHaveBeenCalled();
  stop();
});
