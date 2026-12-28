import { describe, expect, it } from "vitest";
import { SPRING } from "./tokens";
import {
  advanceClock, clamp, diagonalOrder, lerp, mix, progress, rubberBand, snapTarget,
  springAt, springDuration, springKeyframes, staggerDelay,
} from "./physics";

describe("弹簧", () => {
  it.each([6, 10, 16])("阻尼 %i 的初值、解析速度及连续性", damping => {
    const spring = { stiffness: 25, mass: 1, damping };
    const at = (time: number) => springAt(spring, -10, 75, 35, time);
    expect(at(0)).toEqual({ value: -10, velocity: 35 });
    expect(at(1e-9).velocity).toBeCloseTo(35, 4);
    const { value, velocity } = at(0.2);
    expect((at(0.200001).value - at(0.199999).value) / 0.000002).toBeCloseTo(velocity, 5);
    const resumed = springAt(spring, value, 75, velocity, 0.3);
    expect(resumed.value).toBeCloseTo(at(0.5).value, 8);
    expect(resumed.velocity).toBeCloseTo(at(0.5).velocity, 8);
    expect(at(20).value).toBeCloseTo(75, 6);
    expect(at(20).velocity).toBeCloseTo(0, 6);
  });

  it("临界阻尼符合解析解，极大阻尼仍然有限", () => {
    const spring = { stiffness: 8, mass: 2, damping: 8 };
    const state = springAt(spring, 0, 1, 0, 0.5);
    expect(state.value).toBeCloseTo(1 - 2 / Math.E);
    expect(state.velocity).toBeCloseTo(2 / Math.E);
    expect(springAt({ ...spring, damping: 1e5 }, 0, 1, 0, 100).value).toBeGreaterThan(0);
  });

  it.each(Object.values(SPRING))("预设以 60 帧采样，轻微回弹并准确收尾 %o", spring => {
    const { values, duration } = springKeyframes(spring, 30, -70);
    expect(duration).toBeCloseTo((values.length - 1) * 1000 / 60);
    expect(duration).toBeLessThan(700);
    expect(values[0]).toBe(30);
    expect(values[3]).toBeCloseTo(springAt(spring, 30, -70, 0, 0.05).value);
    expect(Math.min(...values)).toBeGreaterThan(-73);
    expect(values[values.length - 1]).toBe(-70);
  });

  it("已在目标时仅有初速度才继续运动", () => {
    expect(springDuration(SPRING.press, 1, 1)).toBe(0);
    expect(springKeyframes(SPRING.press, 1, 1, 2).values[1]).toBeGreaterThan(1);
  });
});

describe("阻尼与吸附", () => {
  it("橡皮筋保留符号、单调且有界", () => {
    expect(rubberBand(0, 50)).toBe(0);
    expect(rubberBand(20, 0)).toBe(0);
    expect(rubberBand(50, 50, 1)).toBe(25);
    let previous = 0;
    for (const d of [1, 5, 50, 500, 5000]) {
      const value = rubberBand(d, 50);
      expect(value).toBeGreaterThan(previous);
      expect(value).toBeLessThan(50);
      expect(rubberBand(-d, 50)).toBe(-value);
      previous = value;
    }
  });

  it("投影以秒为单位，速度不能让吸附跳档", () => {
    const points = [0, 90, 300, 420];
    expect(snapTarget(44, 0, points)).toBe(0);
    expect(snapTarget(0, 300, points)).toBe(1);
    expect(snapTarget(80, 5000, points)).toBe(2);
    expect(snapTarget(410, 5000, points, 0)).toBe(1);
    expect(snapTarget(5, -5000, points, 3)).toBe(2);
    expect(snapTarget(290, -5000, [...points].reverse())).toBe(2);
    expect(snapTarget(0, -1000, [5])).toBe(0);
    expect(snapTarget(0, 0, [])).toBe(-1);
  });
});

it("错开按总长等比压缩，同行列和同时进场", () => {
  expect(staggerDelay(0, 0)).toBe(0);
  expect(staggerDelay(1, 1)).toBe(0);
  expect(staggerDelay(2, 3)).toBe(56);
  expect(staggerDelay(10, 21)).toBe(120);
  expect(staggerDelay(21, 21)).toBe(240);
  expect(staggerDelay(2, 5, 30, 80)).toBe(40);
  expect(diagonalOrder(1, 4)).toBe(diagonalOrder(2, 3));
  expect(diagonalOrder(0, 0)).toBe(0);
});

it("线性插值、反向映射和零区间", () => {
  expect(clamp(-5, -3, 3)).toBe(-3);
  expect(lerp(0, 20, 1.5)).toBe(30);
  expect(mix(0, 20, 1.5)).toBe(20);
  expect(mix(20, 0, -1)).toBe(20);
  expect(progress(2, 5, 1)).toBe(0.75);
  expect(progress(6, 5, 1)).toBe(0);
  expect(progress(2, 2, 2)).toBe(1);
});

it("首帧不计挂载耗时，长帧封顶后不补时，重启独立计时", () => {
  let clock = advanceClock(undefined, 180);
  expect(clock.elapsed).toBe(0);
  for (const [now, elapsed] of [[196, 16], [396, 48], [412, 64], [410, 64], [420, 72]]) {
    clock = advanceClock(clock, now);
    expect(clock.elapsed).toBe(elapsed);
  }
  expect(advanceClock(undefined, 500).elapsed).toBe(0);
});
