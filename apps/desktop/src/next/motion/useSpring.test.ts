import { afterEach, expect, it, vi } from "vitest";
import { springAt, springKeyframes } from "./physics";
import { SPRING } from "./tokens";
import { createSpring, createSpringAnimation } from "./useSpring";

afterEach(() => { vi.unstubAllGlobals(); });

it("首帧延迟、长帧、反向和停止后的位置与速度", () => {
  let tick!: FrameRequestCallback;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { tick = cb; return 1; });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const onChange = vi.fn();
  const { api } = createSpring(1, { onChange, reduced: false });
  api.to(0, { velocity: -2 });
  tick(180);
  expect(onChange).toHaveBeenLastCalledWith(1, -2);
  tick(380);
  const sample = springAt(SPRING.snappy, 1, 0, -2, 0.032);
  expect(onChange).toHaveBeenLastCalledWith(sample.value, sample.velocity);
  api.to(1);
  tick(500);
  expect(onChange).toHaveBeenLastCalledWith(sample.value, sample.velocity);
  api.stop();
  expect(api.get()).toBe(sample.value);
  expect(api.velocity()).toBe(0);
  api.set(0.4);
  expect(onChange).toHaveBeenLastCalledWith(0.4, 0);
});

function layer() {
  const animate = vi.fn((frames: Keyframe[], options: KeyframeAnimationOptions) => {
    let finish!: () => void;
    const finished = new Promise<void>(resolve => { finish = resolve; });
    return { frames, options, currentTime: 0, cancel: vi.fn(), finished, finish };
  });
  return { node: { animate } as unknown as Element, animate };
}

it("共用弹簧时序，退场中反向继承解析速度，旧完成通知不能卸载新内容", async () => {
  const panel = layer();
  const dim = layer();
  const motion = createSpringAnimation(0);
  const exit = vi.fn();
  const play = (target: number, done: () => void) => motion.to(target, SPRING.sheet, false, [
    [panel.node, t => ({ translate: String(t) })],
    [dim.node, t => ({ opacity: 1 - t })],
  ], done);
  play(1, exit);
  const closing = panel.animate.mock.results[0].value;
  const backdrop = dim.animate.mock.results[0].value;
  expect(backdrop.options).toEqual(closing.options);
  expect(backdrop.frames.length).toBe(closing.frames.length);
  closing.currentTime = 97;
  const sample = springAt(SPRING.sheet, 0, 1, 0, 0.097);
  const opened = vi.fn();
  closing.finish();
  play(0, opened);
  expect(closing.cancel).toHaveBeenCalledOnce();
  expect(backdrop.cancel).toHaveBeenCalledOnce();
  const opening = panel.animate.mock.results[1].value;
  expect(opening.frames).toEqual(springKeyframes(SPRING.sheet, sample.value, 0, sample.velocity)
    .values.map(t => ({ translate: String(t) })));
  opening.finish();
  await opening.finished;
  expect(exit).not.toHaveBeenCalled();
  expect(opened).toHaveBeenCalledOnce();
  expect(opening.cancel).toHaveBeenCalledOnce();
  expect(dim.animate.mock.results[1].value.cancel).toHaveBeenCalledOnce();
  expect(motion.stop()).toEqual({ value: 0, velocity: 0 });
});

it("松手同帧改向、重复清理、减少动态和无 WAAPI 时到位", () => {
  const motion = createSpringAnimation(1);
  const { node, animate } = layer();
  const done = vi.fn();
  motion.set(0.3, 1.5);
  motion.to(0, SPRING.sheet, false, [[node, t => ({ opacity: t })]]);
  expect(motion.stop()).toEqual({ value: 0.3, velocity: 1.5 });
  expect(motion.stop()).toEqual({ value: 0.3, velocity: 1.5 });
  expect(animate.mock.results[0].value.cancel).toHaveBeenCalledOnce();
  motion.to(1, SPRING.sheet, true, [[node, t => ({ opacity: t })]], done);
  expect(motion.stop()).toEqual({ value: 1, velocity: 0 });
  expect(animate).toHaveBeenCalledOnce();
  motion.to(0, SPRING.sheet, false, [[{} as Element, () => ({})]], done);
  expect(motion.stop()).toEqual({ value: 0, velocity: 0 });
  expect(done).toHaveBeenCalledTimes(2);
});
