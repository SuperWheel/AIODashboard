import { afterEach, expect, it, vi } from "vitest";
import app from "../NextApp.tsx?raw";
import assistant from "../assistant/Assistant.tsx?raw";
import sheet from "../sheet/ui.tsx?raw";
import { watchKeyboard } from "./keyboard";

afterEach(() => vi.unstubAllGlobals());

it("外壳和背后的画面不随键盘变矮，前景各自让开", () => {
  expect(app.match(/<MotionRoot\s+data-next-shell[^>]*>/)?.[0]).toContain("h-dvh");
  expect(app).not.toContain("--aio-keyboard");
  expect(app).toContain("useLayoutEffect(watchKeyboard, [])");
  expect(assistant).toContain("data-keyboard-lift");
  expect(sheet).toMatch(/data-keyboard-scroll\s+className="nxs-body/);
});

function setup(tag = "input") {
  const style = new Map<string, string>();
  const marks = new Set<string>();
  let frame = 0;
  const queue = new Map<number, () => void>();
  const shell = { getBoundingClientRect: () => ({ top: 0, bottom: 900 }) };
  const panel = {
    parentElement: shell,
    getBoundingClientRect: () => ({ top: 100, bottom: 900 }),
  };
  class Field {
    parentElement = panel;
    box = { top: 580, bottom: 620 };
    type = "text";
    matches(selector: string) { return selector.split(", ").includes(tag); }
    isContentEditable = tag === "editable";
    closest = vi.fn((selector: string) => selector === "[data-next-shell]" ? shell : null);
    getBoundingClientRect() { return this.box; }
    scrollIntoView = vi.fn();
  }
  const field = new Field();
  vi.stubGlobal("HTMLElement", Field);
  vi.stubGlobal("window", new EventTarget());
  const page = Object.assign(new EventTarget(), {
    activeElement: field as Field | null,
    documentElement: {
      style: {
        getPropertyValue: (key: string) => style.get(key) ?? "",
        setProperty: (key: string, value: string) => style.set(key, value),
      },
      toggleAttribute: (key: string, on: boolean) => on ? marks.add(key) : marks.delete(key),
    },
  });
  const listen = vi.spyOn(page, "addEventListener");
  vi.stubGlobal("document", page);
  vi.stubGlobal("getComputedStyle", () => ({ overflowY: "auto" }));
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => {
    queue.set(++frame, fn);
    return frame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => queue.delete(id));
  const stop = watchKeyboard();
  function resize(px: number) {
    style.set("--aio-ime", px + "px");
    window.dispatchEvent(new Event("aioime"));
  }
  function focus(next: Field | null) {
    page.activeElement = null;
    page.dispatchEvent(new Event("focusout"));
    if (!next) return;
    page.activeElement = next;
    page.dispatchEvent(new Event("focusin"));
  }
  const shift = () => [style.get("--aio-keyboard") ?? "0px", marks.has("data-aio-keyboard")];
  function paint() {
    const callbacks = Array.from(queue.values());
    queue.clear();
    callbacks.forEach(fn => fn());
  }
  return { field, other: new Field(), listen, resize, paint, focus, shift, stop };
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
  const { field, resize, paint, stop } = setup("editable");
  field.closest.mockReturnValue(null);
  resize(360);
  paint();
  expect(field.scrollIntoView).not.toHaveBeenCalled();
  stop();
});

it("输入框一失焦就放开，不等系统报键盘收起", () => {
  const { field, resize, paint, focus, shift, stop } = setup();
  resize(336);
  expect(shift()).toEqual(["336px", true]);
  focus(null);
  paint();
  expect(shift()).toEqual(["0px", false]);
  // 失焦后系统还会再报几次键盘高度，不能又变矮
  resize(300);
  expect(shift()).toEqual(["0px", false]);
  resize(0);
  resize(336);
  focus(field);
  paint();
  expect(shift()).toEqual(["336px", true]);
  stop();
});

it("在输入框之间换焦点、中间经过按钮，让出的高度不动", () => {
  const { other, resize, paint, focus, shift, stop } = setup();
  resize(336);
  const change = vi.fn();
  window.addEventListener("aiokeyboard", change);
  const button = Object.assign(Object.create(Object.getPrototypeOf(other)), other, { type: "button" });
  focus(button);
  focus(other);
  paint();
  expect(change).not.toHaveBeenCalled();
  expect(shift()).toEqual(["336px", true]);
  stop();
});

it("焦点落到按钮或单选框上也算收键盘", () => {
  const { other, resize, paint, focus, shift, stop } = setup();
  resize(336);
  other.type = "radio";
  focus(other);
  paint();
  expect(shift()).toEqual(["0px", false]);
  stop();
});

it("焦点还在输入框里、由系统收起键盘时跟着恢复", () => {
  const { resize, shift, stop } = setup();
  resize(336);
  resize(0);
  expect(shift()).toEqual(["0px", false]);
  stop();
});

it("弹层拦住冒泡的焦点事件时也收得到", () => {
  const { listen, stop } = setup();
  expect(listen.mock.calls.map(([type, , capture]) => [type, capture])).toEqual([["focusin", true], ["focusout", true]]);
  stop();
});
