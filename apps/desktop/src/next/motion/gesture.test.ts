import { expect, it, vi } from "vitest";
import { dragPhase, dragVelocity } from "./gesture";

it("按下后先等待，越过阈值才判断归属", () => {
  const claim = vi.fn(() => true);
  expect(dragPhase("idle", "x", 0, 0)).toBe("pending");
  expect(dragPhase("pending", "x", -8, 0, 8, claim)).toBe("pending");
  expect(dragPhase("pending", "x", 1, 20, 8, claim)).toBe("abandoned");
  expect(claim).not.toHaveBeenCalled();
  expect(dragPhase("pending", "x", -9, 1, 8, claim)).toBe("claimed");
  expect(dragPhase("claimed", "x", 1, 50, 8, claim)).toBe("claimed");
  expect(claim).toHaveBeenCalledTimes(1);
});

it("允许自定义阈值和拒绝，放弃后不会重新接管", () => {
  expect(dragPhase("pending", "y", 1, 4, 3)).toBe("claimed");
  expect(dragPhase("pending", "y", 1, -20, 3, () => false)).toBe("abandoned");
  expect(dragPhase("pending", "y", -9, 1)).toBe("abandoned");
  expect(dragPhase("abandoned", "y", 0, 100)).toBe("abandoned");
});

it("只看最近 80ms 的带符号速度，停顿后归零", () => {
  const samples = [
    { position: 120, time: 0 }, { position: 60, time: 50 },
    { position: 30, time: 90 }, { position: 20, time: 130 },
  ];
  expect(dragVelocity(samples)).toBe(-500);
  expect(dragVelocity([...samples, { position: 20, time: 220 }])).toBe(0);
  expect(dragVelocity([])).toBe(0);
  expect(dragVelocity([samples[0], samples[0]])).toBe(0);
});
