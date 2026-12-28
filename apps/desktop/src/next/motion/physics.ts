import { DURATION, STAGGER, type Spring } from "./tokens";

export function clamp(value: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

export function lerp(from: number, to: number, t: number) {
  return from + (to - from) * t;
}

export function progress(value: number, from: number, to: number) {
  return from === to ? Number(value >= to) : clamp((value - from) / (to - from));
}

export function mix(from: number, to: number, t: number) {
  return lerp(from, to, clamp(t));
}

// 以终点为原点，速度单位为每秒，时间单位为秒。
export function springAt(
  { stiffness, damping, mass }: Spring,
  from: number, to: number, velocity: number, tSeconds: number,
) {
  if (tSeconds <= 0) return { value: from, velocity };
  const t = tSeconds;
  const x = from - to;
  const decay = damping / (2 * mass);
  const omega2 = stiffness / mass;
  const discriminant = decay ** 2 - omega2;
  const b = velocity + decay * x;
  let position: number;
  let speed: number;
  if (Math.abs(discriminant) < 1e-8 * omega2) {
    const envelope = Math.exp(-decay * t);
    position = envelope * (x + b * t);
    speed = envelope * b - decay * position;
  } else if (discriminant < 0) {
    const w = Math.sqrt(-discriminant);
    const envelope = Math.exp(-decay * t);
    const cos = Math.cos(w * t);
    const sin = Math.sin(w * t);
    position = envelope * (x * cos + b * sin / w);
    speed = envelope * (b * cos - x * w * sin) - decay * position;
  } else {
    // 分别计算两项衰减，避免双曲函数溢出。
    const w = Math.sqrt(discriminant);
    const slow = -omega2 / (decay + w);
    const fast = -decay - w;
    const a = (velocity - fast * x) / (2 * w);
    const first = a * Math.exp(slow * t);
    const second = (x - a) * Math.exp(fast * t);
    position = first + second;
    speed = slow * first + fast * second;
  }
  return { value: to + position, velocity: speed };
}

const FRAME_MS = 1000 / 60;
const MAX_STEP_MS = 32;

// 首帧可能在挂载长任务之后。丢掉超时部分，下一帧不追赶。
export function advanceClock(previous: { time: number; elapsed: number } | undefined, now: number) {
  if (!previous) return { time: now, elapsed: 0 };
  const time = Math.max(previous.time, now);
  return { time, elapsed: previous.elapsed + Math.min(time - previous.time, MAX_STEP_MS) };
}

export function springDuration(spring: Spring, from: number, to: number, velocity = 0) {
  if (from === to && velocity === 0) return 0;
  const range = Math.max(Math.abs(to - from), Math.abs(velocity) / 30, 0.001);
  for (let frame = 1; frame <= 600; frame++) {
    const state = springAt(spring, from, to, velocity, frame / 60);
    if (Math.abs(state.value - to) <= range * 0.001 && Math.abs(state.velocity) <= range * 0.01) {
      return frame * FRAME_MS;
    }
  }
  return 600 * FRAME_MS;
}

export function springKeyframes(spring: Spring, from: number, to: number, velocity = 0) {
  const duration = springDuration(spring, from, to, velocity);
  const values = [from];
  for (let frame = 1; frame < Math.round(duration / FRAME_MS); frame++) {
    values.push(springAt(spring, from, to, velocity, frame / 60).value);
  }
  values.push(to);
  return { values, duration };
}

export function rubberBand(distance: number, dimension: number, constant = 0.55) {
  if (dimension <= 0 || constant <= 0 || distance === 0) return 0;
  return Math.sign(distance) * dimension / (1 + dimension / (Math.abs(distance) * constant));
}

// 速度为 px/s。给定起点时，整次拖动最多跨一档。
export function snapTarget(position: number, velocity: number, points: readonly number[], fromIndex?: number) {
  if (!points.length) return -1;
  const nearest = (x: number) => points.reduce((best, point, i) =>
    Math.abs(point - x) < Math.abs(points[best] - x) ? i : best, 0);
  const start = clamp(fromIndex ?? nearest(position), 0, points.length - 1);
  return clamp(nearest(position + velocity * DURATION.projection / 1000), start - 1, start + 1);
}

export function staggerDelay(index: number, count: number, step: number = STAGGER.step, maxTotal: number = STAGGER.maxTotal) {
  if (count <= 1) return 0;
  return clamp(index, 0, count - 1) * Math.max(0, Math.min(step, maxTotal / (count - 1)));
}

export function diagonalOrder(row: number, col: number) {
  return row + col;
}
