import { afterEach, expect, it, vi } from "vitest";
import { animateTo } from "./animate";

afterEach(() => { vi.unstubAllGlobals(); });

it("反向播放从当前值开始，旧动画取消和新动画完成都释放效果", async () => {
  const style = { getPropertyValue: () => "0.42" };
  vi.stubGlobal("getComputedStyle", () => style);
  const animate = vi.fn(() => {
    let finish!: () => void;
    let cancel!: () => void;
    const finished = new Promise<void>((resolve, reject) => {
      finish = resolve;
      cancel = vi.fn(reject);
    });
    return { finish, cancel, finished };
  });
  const el = { animate } as unknown as Element;
  const first = animateTo(el, [{ opacity: 0 }, {}], { duration: 200 });
  const second = animateTo(el, [{}, { opacity: 0 }], { duration: 140 });
  expect(animate).toHaveBeenLastCalledWith([{ opacity: "0.42" }, { opacity: 0 }], expect.anything());
  expect(await first.finished).toBe(false);
  expect(animate.mock.results[0].value.cancel).toHaveBeenCalledTimes(1);
  const last = animate.mock.results[1].value;
  last.finish();
  expect(await second.finished).toBe(true);
  second.cancel();
  expect(last.cancel).toHaveBeenCalledTimes(1);
});

it("没有动画接口时直接完成", async () => {
  const handle = animateTo({} as Element, [{ opacity: 0 }], { duration: 100 });
  expect(await handle.finished).toBe(true);
});
