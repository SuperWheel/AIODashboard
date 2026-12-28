import { clamp, rubberBand, springKeyframes } from "./physics";
import { SPRING } from "./tokens";

export const PULL_THRESHOLD = 140;
const HYSTERESIS = 12;
const BAND = 560 / 3; // 140px 手指行程对应 80px 位移。
const DECAY_MS = 325;
const STOP_DISTANCE = 0.5;
const MAX_BOUNCE = 36;
const UNIT_PEAK = Math.max(...springKeyframes(SPRING.gentle, 0, 0, 1).values);

// 正方向是向后滚。只有越过两端的部分需要阻尼。
export function pullPosition(raw: number, max: number) {
  const left = clamp(raw, 0, max);
  return left + rubberBand(raw - left, BAND, 1);
}

// 打断回弹时还原手指坐标，避免同一段位移被阻尼两次。
export function pullOrigin(position: number, max: number) {
  const left = clamp(position, 0, max);
  const extra = position - left;
  return left + extra / (1 - Math.abs(extra) / BAND);
}

export function pullArmed(distance: number, armed: boolean, threshold = PULL_THRESHOLD) {
  return distance > 0 && distance >= Math.max(1, threshold) - (armed ? HYSTERESIS : 0);
}

export function dragRow(start: number, dx: number, max: number, armed: boolean, threshold = PULL_THRESHOLD) {
  const origin = pullOrigin(start, max);
  return {
    position: pullPosition(origin - dx, max),
    // 按住惯性冲出或上次回弹的画面，已有的空隙不算本次手指行程。
    armed: pullArmed(Math.min(origin, max) - dx - max, armed, threshold),
  };
}

// 弹簧响应与初速度成正比，按同一条曲线的峰值限制撞边速度。
export function bounceVelocity(velocity: number, extra = 0) {
  const limit = Math.max(0, MAX_BOUNCE - Math.abs(extra)) / UNIT_PEAK;
  return clamp(velocity, -limit, limit);
}

// 速度用 px/s，时间用 ms。只计算滑行，撞边后的剩余速度交给弹簧。
export function glidePlan(start: number, velocity: number, max: number) {
  const distance = velocity * DECAY_MS / 1000;
  const edge = velocity > 0 ? max : 0;
  const remaining = distance - (edge - start);
  if (start < 0 || start > max || !max || Math.abs(distance) <= STOP_DISTANCE) {
    return { end: clamp(start, 0, max), duration: 0, impact: 0 };
  }
  if (remaining * Math.sign(velocity) > STOP_DISTANCE) {
    return {
      end: edge,
      duration: DECAY_MS * Math.log(distance / remaining),
      impact: remaining * 1000 / DECAY_MS,
    };
  }
  return {
    end: clamp(start + distance, 0, max),
    duration: DECAY_MS * Math.log(Math.abs(distance) / STOP_DISTANCE),
    impact: 0,
  };
}

export function glideProgress(elapsed: number, duration: number) {
  if (duration <= 0) return 1;
  return Math.expm1(-clamp(elapsed, 0, duration) / DECAY_MS) / Math.expm1(-duration / DECAY_MS);
}
