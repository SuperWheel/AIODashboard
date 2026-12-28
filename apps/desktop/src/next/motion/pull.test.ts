import { expect, it } from "vitest";
import { springAt } from "./physics";
import {
  bounceVelocity, dragRow, glidePlan, glideProgress, pullArmed, pullOrigin, pullPosition,
} from "./pull";
import { SPRING } from "./tokens";

it("区间内跟手，两端对称，越拉越重", () => {
  expect(pullPosition(50, 100)).toBe(50);
  expect(pullPosition(240, 100)).toBeCloseTo(180);
  expect(pullPosition(-140, 100)).toBeCloseTo(-80);
  let lastStep = 10;
  for (let d = 0; d < 500; d += 10) {
    const step = pullPosition(d + 10, 0) - pullPosition(d, 0);
    expect(step).toBeGreaterThan(0);
    expect(step).toBeLessThan(lastStep);
    lastStep = step;
  }
});

it("从中间一次拉过末尾，只算越界部分，左端再远也不开", () => {
  expect(dragRow(40, -199.5, 100, false).armed).toBe(false);
  expect(dragRow(40, -200, 100, false)).toEqual({ position: 180, armed: true });
  expect(dragRow(40, 200, 100, true).armed).toBe(false);
});

it("达到 140 后退到 128 仍保持，再退才解除", () => {
  expect(pullArmed(139.99, false)).toBe(false);
  expect(pullArmed(140, false)).toBe(true);
  expect(pullArmed(128, true)).toBe(true);
  expect(pullArmed(127.99, true)).toBe(false);
  expect(pullArmed(130, false)).toBe(false);
  expect(pullArmed(0, true, 8)).toBe(false);
});

it("不足一屏仍可左右拉动，松手没有滑行距离", () => {
  expect(dragRow(0, -140, 0, false)).toEqual({ position: 80, armed: true });
  expect(dragRow(0, 140, 0, false)).toEqual({ position: -80, armed: false });
  for (const start of [-80, 0, 80]) {
    expect(glidePlan(start, 3000, 0)).toEqual({ end: 0, duration: 0, impact: 0 });
  }
});

it("按住回弹不会跳，惯性或上一次拉开的距离不触发新手势", () => {
  for (const raw of [-250, -8, 0, 32, 100, 240, 360]) {
    const position = pullPosition(raw, 100);
    expect(pullOrigin(position, 100)).toBeCloseTo(raw);
    expect(dragRow(position, 0, 100, false).position).toBeCloseTo(position);
  }
  expect(dragRow(136, -120, 100, false).armed).toBe(false);
  expect(dragRow(180, -140, 100, false).armed).toBe(true);
  expect(dragRow(99, -1, 100, false).armed).toBe(false);
  expect(glidePlan(100, 5000, 100).impact).toBe(5000);
});

it("左端回弹中反向横跨整排，先走完左端阻尼行程才计算末尾阈值", () => {
  expect(dragRow(-80, -379, 100, false).armed).toBe(false);
  expect(dragRow(-80, -380, 100, false)).toEqual({ position: 180, armed: true });
});

it("自由滑行按 325ms 指数衰减，停住不漂移", () => {
  const { end, duration, impact } = glidePlan(50, 1000, 500);
  expect(end).toBe(375);
  expect(impact).toBe(0);
  expect(glideProgress(0, duration)).toBe(0);
  expect(glideProgress(325, duration)).toBeCloseTo(1 - Math.exp(-1), 2);
  expect(glideProgress(duration + 1, duration)).toBe(1);
  expect(glidePlan(50, 0, 500)).toEqual({ end: 50, duration: 0, impact: 0 });
  expect(glidePlan(375, -1000, 500).end).toBe(50);
  expect(glidePlan(50, 1000, 374.999)).toEqual({ end: 374.999, duration, impact: 0 });
});

it("两端在半程撞边时速度减半，已经越界只回弹", () => {
  for (const sign of [-1, 1]) {
    const plan = glidePlan(162.5, sign * 1000, 325);
    expect(plan.end).toBe(sign > 0 ? 325 : 0);
    expect(plan.duration).toBeCloseTo(325 * Math.log(2));
    expect(plan.impact).toBeCloseTo(sign * 500);
    expect(glideProgress(plan.duration / 2, plan.duration)).toBeCloseTo(2 - Math.sqrt(2));
  }
  expect(glidePlan(-40, 2500, 100)).toEqual({ end: 0, duration: 0, impact: 0 });
  expect(glidePlan(120, -500, 100)).toEqual({ end: 100, duration: 0, impact: 0 });
});

it("保留小速度，快速撞边的实际弹簧峰值约 36px", () => {
  expect(bounceVelocity(-300)).toBe(-300);
  expect(bounceVelocity(3000, 80)).toBe(0);
  for (const sign of [-1, 1]) {
    const speed = bounceVelocity(sign * 8000);
    const offsets = Array.from({ length: 600 }, (_, ms) =>
      sign * springAt(SPRING.gentle, 0, 0, speed, ms / 1000).value);
    expect(Math.max(...offsets)).toBeCloseTo(36, 0);
    expect(Math.min(...offsets)).toBeGreaterThan(-0.1);
  }
});
