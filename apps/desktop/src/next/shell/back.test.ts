import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { goBack, pushBack } from "./back";

class Key extends Event {
  key: string;
  constructor(type: string, init: KeyboardEventInit) {
    super(type, init);
    this.key = init.key ?? "";
  }
}

let page: EventTarget;
beforeEach(() => {
  page = new EventTarget();
  vi.stubGlobal("KeyboardEvent", Key);
  vi.stubGlobal("document", { querySelectorAll: () => [], activeElement: page, body: page });
});
afterEach(() => vi.unstubAllGlobals());

it("没有可退的返回 false，由系统把应用退到后台", () => {
  expect(goBack()).toBe(false);
});

it("后打开的一层先退，注销后轮到前一层", () => {
  const first = vi.fn();
  const second = vi.fn();
  const dropFirst = pushBack(first);
  const dropSecond = pushBack(second);
  expect(goBack()).toBe(true);
  expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1]);
  dropSecond();
  expect(goBack()).toBe(true);
  expect(first).toHaveBeenCalledTimes(1);
  dropFirst();
  expect(goBack()).toBe(false);
});

it("弹窗认了 Esc，就不再退下面的页面", () => {
  const under = vi.fn();
  const drop = pushBack(under);
  page.addEventListener("keydown", (e) => (e as Key).key === "Escape" && e.preventDefault());
  expect(goBack()).toBe(true);
  expect(under).not.toHaveBeenCalled();
  drop();
});
