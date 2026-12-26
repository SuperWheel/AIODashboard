import { describe, expect, it } from "vitest";
import { arcGeometry } from "./arc";

const numbers = (path: string) => (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

describe("arcGeometry", () => {
  it("完全鼓起时与画板 GlassAgentVoiceSwipe 的坐标一致", () => {
    const g = arcGeometry(358, 1);
    const board = numbers(
      "M27,154 A27,27 0 0 1 18.27,101.45 Q179.0,46.55 339.73,101.45 A27,27 0 0 1 331,154 Z"
    );
    numbers(g.bar).forEach((v, i) => expect(Math.abs(v - board[i])).toBeLessThan(0.1));
    const cancel = numbers(g.cancel.path);
    expect(cancel[0]).toBe(25);
    expect(cancel[1]).toBeCloseTo(64.2, 0);
    expect(cancel[cancel.length - 2]).toBe(148);
    expect(cancel[cancel.length - 1]).toBeCloseTo(40.02, 0);
    expect(g.cancel.label.x).toBe(86.5);
    expect(g.cancel.label.y).toBeCloseTo(48.1, 0);
    expect(g.cancel.label.angle).toBeCloseTo(-11.1, 0);
    expect(g.edit.label.x).toBe(271.5);
    expect(g.edit.label.angle).toBeCloseTo(11.1, 0);
  });

  it("没有鼓起时就是普通胶囊", () => {
    const g = arcGeometry(358, 0);
    expect(numbers(g.bar).slice(7, 9)).toEqual([27, 100]);
    expect(g.cancel.label.angle).toBeCloseTo(0);
  });

  it("换一个屏幕宽度，中点仍升高 26px，两端对齐", () => {
    for (const width of [328, 398, 440]) {
      const g = arcGeometry(width, 1);
      const [, , , , , , , , endY, , ctrlY] = numbers(g.bar);
      expect((endY + ctrlY) / 2).toBeCloseTo(74, 1);
      expect(numbers(g.edit.path).slice(-2)[0]).toBe(width - 25);
    }
  });
});
