import { useLayoutEffect, useRef } from "react";
import type { MouseEvent, PointerEvent as ReactPointerEvent } from "react";

/** 触屏松手后浏览器补发 click 的最长间隔 */
const CLICK_AFTER_RELEASE_MS = 400;

export function useLongPress(onLongPress: () => void) {
  const callback = useRef(onLongPress);
  const gesture = useRef<AbortController | null>(null);
  const pointerType = useRef("");

  useLayoutEffect(() => {
    callback.current = onLongPress;
  }, [onLongPress]);
  useLayoutEffect(() => () => gesture.current?.abort(), []);

  function fire(pointerId: number) {
    gesture.current?.abort();

    // 弹窗已覆盖原目标，松手的 click 可能落在遮罩或弹窗按钮上。
    // 只拦这次手势自己的 click：松手前的按键不解除，松手后很快失效，不误伤读屏器的激活。
    const guard = new AbortController();
    gesture.current = guard;
    const options = { capture: true, signal: guard.signal };
    const clear = () => guard.abort();
    window.addEventListener("pointerdown", clear, options);
    window.addEventListener("pointercancel", clear, options);
    window.addEventListener("pointerup", (event) => {
      if (event.pointerId === pointerId) window.setTimeout(clear, CLICK_AFTER_RELEASE_MS);
    }, options);
    window.addEventListener("click", (event) => {
      clear();
      event.preventDefault();
      event.stopImmediatePropagation();
    }, options);
    callback.current();
  }

  function onPointerDown(event: ReactPointerEvent<HTMLElement>) {
    event.stopPropagation();
    pointerType.current = event.pointerType;
    if (!event.isPrimary || event.button !== 0) return;

    gesture.current?.abort();
    const pending = new AbortController();
    gesture.current = pending;
    const options = { capture: true, signal: pending.signal };
    const { pointerId, clientX, clientY } = event;
    const cancel = () => pending.abort();
    const release = (e: PointerEvent) => {
      if (e.pointerId === pointerId) cancel();
    };
    const timer = window.setTimeout(() => fire(pointerId), 450);
    pending.signal.addEventListener("abort", () => window.clearTimeout(timer));

    // 在窗口上跟踪移出卡片的指针，避免把子按钮的短按重定向到父卡。
    window.addEventListener("pointermove", (e) => {
      if (e.pointerId === pointerId && Math.hypot(e.clientX - clientX, e.clientY - clientY) > 8) {
        cancel();
      }
    }, options);
    window.addEventListener("pointerup", release, options);
    window.addEventListener("pointercancel", release, options);
    window.addEventListener("scroll", cancel, options);
    window.addEventListener("blur", cancel, { signal: pending.signal });
  }

  function onContextMenu(event: MouseEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    // 触屏也可能合成系统菜单，仍以本次长按的计时和取消结果为准。
    const type = (event.nativeEvent as PointerEvent).pointerType || pointerType.current;
    if (type && type !== "mouse") return;
    // 右键松开不产生 click，不需要拦截
    gesture.current?.abort();
    callback.current();
  }

  return { onPointerDown, onContextMenu };
}
