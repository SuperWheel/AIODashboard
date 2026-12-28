/** 按住与上滑的判定。全部是纯函数，坐标单位为 CSS px，y 向下为正。 */

/** 按住多久算长按 */
export const HOLD_MS = 380;
/** 长按成立之前，移动超过这个距离就不再算点按或长按 */
export const HOLD_SLOP = 10;

export type PressPhase = "idle" | "pressing" | "holding" | "placing" | "discarded";
export interface PressState {
  phase: PressPhase;
  pointer_id: number;
  x: number;
  y: number;
}
export type PressInput =
  | { type: "down"; pointer_id: number; x: number; y: number }
  | { type: "move"; pointer_id: number; x: number; y: number }
  | { type: "elapsed" }
  | { type: "up"; pointer_id: number }
  | { type: "cancel"; pointer_id: number };
export type PressOutput =
  | { type: "tap" }
  | { type: "hold" }
  | { type: "drag"; dx: number; dy: number }
  | { type: "release" }
  | { type: "interrupt" };

// 语音的 drag 已有上滑取消的含义，移位不能传给语音处理器。
export type Placement =
  | { type: "place"; dy: number }
  | { type: "drop"; cancelled: boolean };

export const PRESS_IDLE: PressState = { phase: "idle", pointer_id: -1, x: 0, y: 0 };

/** 一次按压的状态流转。elapsed 由外部计时器在 HOLD_MS 后送入。第二根手指一律忽略。 */
export function pressStep(
  state: PressState,
  input: PressInput,
  movable = false
): { state: PressState; output?: PressOutput; placement?: Placement } {
  if (input.type === "down") {
    if (state.phase !== "idle") return { state };
    return { state: { phase: "pressing", pointer_id: input.pointer_id, x: input.x, y: input.y } };
  }
  if (input.type === "elapsed") {
    if (state.phase !== "pressing") return { state };
    return { state: { ...state, phase: "holding" }, output: { type: "hold" } };
  }
  if (state.phase === "idle" || input.pointer_id !== state.pointer_id) return { state };
  // 横移作废后仍要等松手，才能拦住可能落在下面页面上的 click。
  if (state.phase === "discarded") return { state: input.type === "move" ? state : PRESS_IDLE };
  const holding = state.phase === "holding";
  if (state.phase === "placing" && input.type !== "move") {
    return { state: PRESS_IDLE, placement: { type: "drop", cancelled: input.type === "cancel" } };
  }
  switch (input.type) {
    case "move": {
      const dx = input.x - state.x;
      const dy = input.y - state.y;
      if (holding) return { state, output: { type: "drag", dx, dy } };
      if (state.phase === "placing") return { state, placement: { type: "place", dy } };
      if (Math.hypot(dx, dy) <= HOLD_SLOP) return { state };
      if (!movable) return { state: PRESS_IDLE };
      if (Math.abs(dy) <= Math.abs(dx)) return { state: { ...state, phase: "discarded" } };
      if (Math.abs(dy) <= HOLD_SLOP) return { state };
      return { state: { ...state, phase: "placing" }, placement: { type: "place", dy } };
    }
    case "up":
      return { state: PRESS_IDLE, output: { type: holding ? "release" : "tap" } };
    case "cancel":
      return holding ? { state: PRESS_IDLE, output: { type: "interrupt" } } : { state: PRESS_IDLE };
  }
}

/** 松手会发生什么 */
export type Release = "send" | "cancel" | "edit";

/** 上滑多少才算选了取消或编辑；退回时要低于 LIFT_OFF 才还原，避免在边界上闪 */
const LIFT_ON = 40;
const LIFT_OFF = 28;
/** 从这里开始鼓起，到判定线正好完全鼓起：两段按钮先完整出现，再亮起其中一段 */
const BULGE_FROM = 8;
/** 偏左超过这个角度（与正上方的夹角）才是取消；已经在取消时放宽到 CANCEL_LEAVE */
const CANCEL_ENTER = 10;
const CANCEL_LEAVE = 4;

/** 录音条鼓起的程度，0 到 1，跟着手指走 */
export function bulgeOf(dy: number): number {
  const t = (-dy - BULGE_FROM) / (LIFT_ON - BULGE_FROM);
  return Math.min(1, Math.max(0, t));
}

/**
 * 对话里听写时的方向判定：只看相对按下点的方向，不看手指落在哪个按钮上。
 * 几乎正上方时算编辑：文字还在，也没有发出去，是最不会出错的一种。
 */
export function classifySwipe(prev: Release, dx: number, dy: number): Release {
  const up = -dy;
  if (up < (prev === "send" ? LIFT_ON : LIFT_OFF)) return "send";
  const leftward = (Math.atan2(-dx, up) * 180) / Math.PI;
  return leftward > (prev === "cancel" ? CANCEL_LEAVE : CANCEL_ENTER) ? "cancel" : "edit";
}

/** 长按小球时只有取消：× 的下沿在小球上方约 106px，手指碰到它之前就算到了 */
const ORB_CANCEL_ON = 84;
const ORB_CANCEL_OFF = 68;
export function classifyOrbSwipe(prev: Release, dy: number): Release {
  return -dy >= (prev === "cancel" ? ORB_CANCEL_OFF : ORB_CANCEL_ON) ? "cancel" : "send";
}
