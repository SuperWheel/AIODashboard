import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react";
import { HOLD_MS, PRESS_IDLE, pressStep, type Placement, type PressInput, type PressOutput } from "./gesture";

const GHOST_CLICK_MS = 400;

/**
 * 松手后浏览器还会补一次 click，触屏上按手指位置重新命中元素。
 * 这时画面往往已经换了，点会落到刚出现的背景层上，把面板又关掉。
 */
export function swallowClick() {
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("pointerdown", stop, true);
  };
  const onClick = (e: globalThis.MouseEvent) => {
    // detail 为 0 是键盘或读屏触发的，不是这次按压补发的
    if (e.detail === 0) return;
    e.preventDefault();
    e.stopPropagation();
    stop();
  };
  const timer = setTimeout(stop, GHOST_CLICK_MS);
  window.addEventListener("click", onClick, true);
  window.addEventListener("pointerdown", stop, true);
}

interface PlacementHandlers {
  onStart(e: PointerEvent<HTMLElement>): void;
  onChange(event: Placement, time: number): void;
}

/**
 * 把一次按压交给 pressStep。按下之后监听挂在 window 上：
 * 长按成立时画面会整个换掉，手指下的元素可能已经不是原来那个。
 */
export function usePress(onOutput: (output: PressOutput) => void, placement?: PlacementHandlers) {
  const handler = useRef({ onOutput, placement });
  handler.current = { onOutput, placement };
  const stop = useRef<(() => void) | null>(null);
  const abort = useRef<(() => void) | null>(null);
  // 按着的时候被卸载，按系统打断处理，不能让录音一直开着
  useEffect(() => () => abort.current?.(), []);

  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0 || stop.current) return;
      // 不让浏览器补发鼠标事件，否则会抢走输入框的焦点
      e.preventDefault();
      let state = PRESS_IDLE;
      placement?.onStart(e);
      const feed = (input: PressInput, time = 0) => {
        const step = pressStep(state, input, !!placement);
        if (state.phase === "pressing" && step.state.phase !== "pressing") clearTimeout(timer);
        state = step.state;
        if (state.phase === "idle") stop.current?.();
        if (step.output) handler.current.onOutput(step.output);
        if (step.placement) {
          if (step.placement.type === "drop" && step.placement.cancelled) swallowClick();
          handler.current.placement?.onChange(step.placement, time);
        }
      };
      const id = e.pointerId;
      const point = (type: "down" | "move", p: { pointerId: number; clientX: number; clientY: number }) =>
        ({ type, pointer_id: p.pointerId, x: p.clientX, y: p.clientY }) as const;
      const onMove = (p: globalThis.PointerEvent) => feed(point("move", p), p.timeStamp);
      const onUp = (p: globalThis.PointerEvent) => {
        if (p.pointerId === id) swallowClick();
        // 快速滑动时最后一次移动可能只体现在松手的坐标里
        feed(point("move", p), p.timeStamp);
        feed({ type: "up", pointer_id: p.pointerId }, p.timeStamp);
      };
      const onCancel = (p: globalThis.PointerEvent) =>
        feed({ type: "cancel", pointer_id: p.pointerId });
      const onBlur = () => feed({ type: "cancel", pointer_id: id });
      abort.current = onBlur;

      const timer = setTimeout(() => feed({ type: "elapsed" }), HOLD_MS);
      feed(point("down", e));
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("blur", onBlur);
      stop.current = () => {
        clearTimeout(timer);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("blur", onBlur);
        stop.current = null;
        abort.current = null;
      };
    },
    onMouseDown: (e: MouseEvent) => e.preventDefault(),
    // 长按在触屏和 macOS 上会弹系统菜单
    onContextMenu: (e: MouseEvent) => e.preventDefault(),
  };
}
