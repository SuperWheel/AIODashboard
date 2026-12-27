import { DRAG_SLOP, DURATION } from "./tokens";

export type DragAxis = "x" | "y";
export type DragPhase = "idle" | "pending" | "claimed" | "abandoned";
export type DragSample = { time: number; position: number };

export function dragPhase(
  phase: DragPhase, axis: DragAxis, dx: number, dy: number,
  slop: number = DRAG_SLOP, shouldClaim?: () => boolean,
): DragPhase {
  if (phase === "idle") return "pending";
  if (phase !== "pending" || Math.hypot(dx, dy) <= slop) return phase;
  const [main, cross] = axis === "x" ? [dx, dy] : [dy, dx];
  if (Math.abs(main) <= Math.abs(cross) || shouldClaim?.() === false) return "abandoned";
  return "claimed";
}

// 采样时间用毫秒，速度用 px/s。松手前停顿不应带入之前的惯性。
export function dragVelocity(samples: readonly DragSample[]) {
  const last = samples[samples.length - 1];
  if (!last) return 0;
  const first = samples.find(s => last.time - s.time <= DURATION.velocityWindow);
  if (!first || last.time <= first.time) return 0;
  return (last.position - first.position) * 1000 / (last.time - first.time);
}
