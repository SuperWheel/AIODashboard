import { rubberBand } from "./physics";

export function atRowEnd(left: number, max: number) {
  return left >= max - 1;
}

export function pullDistance(distance: number, threshold: number) {
  const limit = Math.max(1, threshold);
  const pull = Math.max(0, distance);
  return {
    offset: rubberBand(pull, limit * 4, 1),
    armed: pull >= limit,
  };
}
