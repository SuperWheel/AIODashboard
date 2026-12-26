import { describe, expect, it } from "vitest";
import {
  HOLD_SLOP,
  PRESS_IDLE,
  bulgeOf,
  classifyOrbSwipe,
  classifySwipe,
  pressStep,
  type PressInput,
  type PressOutput,
  type Release,
} from "./gesture";

function run(inputs: PressInput[]): PressOutput[] {
  let state = PRESS_IDLE;
  const out: PressOutput[] = [];
  for (const input of inputs) {
    const step = pressStep(state, input);
    state = step.state;
    if (step.output) out.push(step.output);
  }
  return out;
}
const down: PressInput = { type: "down", pointer_id: 1, x: 100, y: 100 };
const up: PressInput = { type: "up", pointer_id: 1 };

describe("pressStep", () => {
  it("没到时长就松手是点按，到了时长是长按加松手", () => {
    expect(run([down, up])).toEqual([{ type: "tap" }]);
    expect(run([down, { type: "elapsed" }, up])).toEqual([{ type: "hold" }, { type: "release" }]);
  });

  it("长按成立之前手指移开就作废，成立之后移动变成拖动", () => {
    const far: PressInput = { type: "move", pointer_id: 1, x: 100 + HOLD_SLOP + 1, y: 100 };
    expect(run([down, far, { type: "elapsed" }, up])).toEqual([]);
    const near: PressInput = { type: "move", pointer_id: 1, x: 104, y: 97 };
    expect(run([down, near, { type: "elapsed" }, { ...near, x: 60, y: 20 }])).toEqual([
      { type: "hold" },
      { type: "drag", dx: -40, dy: -80 },
    ]);
  });

  it("系统打断时，长按给出 interrupt，点按什么都不做", () => {
    expect(run([down, { type: "elapsed" }, { type: "cancel", pointer_id: 1 }])).toEqual([
      { type: "hold" },
      { type: "interrupt" },
    ]);
    expect(run([down, { type: "cancel", pointer_id: 1 }])).toEqual([]);
  });

  it("忽略第二根手指", () => {
    expect(
      run([
        down,
        { type: "down", pointer_id: 2, x: 0, y: 0 },
        { type: "up", pointer_id: 2 },
        { type: "elapsed" },
        { type: "move", pointer_id: 2, x: 0, y: 0 },
        up,
      ])
    ).toEqual([{ type: "hold" }, { type: "release" }]);
  });
});

describe("classifySwipe", () => {
  it("不上滑就是发送，横着滑也不算", () => {
    expect(classifySwipe("send", 0, 0)).toBe("send");
    expect(classifySwipe("send", -160, -20)).toBe("send");
    expect(classifySwipe("send", 40, 60)).toBe("send");
  });

  it("往左上是取消，往右上是编辑，与滑多远无关", () => {
    for (const far of [1, 2, 6]) {
      expect(classifySwipe("send", -30 * far, -45 * far)).toBe("cancel");
      expect(classifySwipe("send", 30 * far, -45 * far)).toBe("edit");
    }
  });

  it("几乎正上方算编辑，不会误丢内容", () => {
    expect(classifySwipe("send", 0, -80)).toBe("edit");
    expect(classifySwipe("send", -6, -80)).toBe("edit");
  });

  it("边界上不来回闪", () => {
    let state: Release = "send";
    const seen = [-39, -41, -38, -30, -27].map((dy) => (state = classifySwipe(state, 20, dy)));
    expect(seen).toEqual(["send", "edit", "edit", "edit", "send"]);
    expect(classifySwipe("cancel", -10, -80)).toBe("cancel");
    expect(classifySwipe("edit", -10, -80)).toBe("edit");
  });
});

describe("上滑的其他量", () => {
  it("鼓起程度跟手指走并封顶", () => {
    expect(bulgeOf(30)).toBe(0);
    expect(bulgeOf(-12)).toBe(0);
    expect(bulgeOf(-36)).toBeCloseTo(0.5);
    expect(bulgeOf(-400)).toBe(1);
  });

  it("小球上滑到 × 附近取消，滑回来恢复发送", () => {
    expect(classifyOrbSwipe("send", -83)).toBe("send");
    expect(classifyOrbSwipe("send", -84)).toBe("cancel");
    expect(classifyOrbSwipe("cancel", -70)).toBe("cancel");
    expect(classifyOrbSwipe("cancel", -60)).toBe("send");
  });
});
